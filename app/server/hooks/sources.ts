// Poll sources (CORE-7): for tools that cannot send webhooks. A source GETs a URL on an interval and feeds each returned
// item into the SAME pipeline as a webhook (stored raw, deduplicated, shape learned, workflows triggered), through a
// hook of its own, so workflows trigger on `trigger.hook: <source hook id>`. That hook is created disabled for HTTP:
// nobody can POST into a source. Rules: egress is allowlisted per source (every hop); secrets come from the Vault as
// consumer `source:<id>` and are masked in everything recorded; each item's id (id_path) is its idempotency key, so a
// re-poll never duplicates; a failing source backs off (doubling, capped at 1 h) and records why.
import { parseJsonExact } from "./exact_json.ts";
import { boundDepth } from "./ingress.ts";
import type { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import type { Audit } from "../store/db.ts";
import type { Ingress } from "./ingress.ts";
import { safeFetch, validateHostPatterns } from "../security/ssrf.ts";
import { resolve, checkTemplates, ExprError } from "../engine/expr.ts";
import { maskText } from "../engine/engine.ts";

export type SourceDef = { name: string; url: string; interval_s: number; headers?: Record<string, string>; items_path?: string; id_path?: string; egress_allow: string[]; max_items?: number };
type SourceRow = { id: string; hook_id: string; def_json: string; enabled: number; next_at: number; fails: number; last_status: string | null };

export const SOURCE_LIMITS = { minIntervalS: 30, maxIntervalS: 86_400, maxItems: 500, maxBackoffS: 3600 } as const;
const PATH_RE = /^[A-Za-z0-9_$-]{1,64}(\.[A-Za-z0-9_$-]{1,64}){0,7}$/;

function dig(v: unknown, path: string): unknown {
  let cur = v;
  for (const k of path.split(".")) { if (cur && typeof cur === "object" && Object.hasOwn(cur, k)) cur = (cur as Record<string, unknown>)[k]; else return undefined; }
  return cur;
}

export function validateSource(d: unknown): string[] {
  const x = d as SourceDef;
  if (!x || typeof x !== "object") return ["source must be an object"];
  const errs: string[] = [];
  if (typeof x.name !== "string" || !x.name) errs.push("name required");
  try { const u = new URL(String(x.url).replace(/\{\{[^{}]*\}\}/g, "x")); if (!/^https?:$/.test(u.protocol)) errs.push("url must be http(s)"); } catch { errs.push("url must be a URL"); }
  if (!Number.isInteger(x.interval_s) || x.interval_s < SOURCE_LIMITS.minIntervalS || x.interval_s > SOURCE_LIMITS.maxIntervalS) errs.push(`interval_s must be ${SOURCE_LIMITS.minIntervalS}..${SOURCE_LIMITS.maxIntervalS}`);
  if (!Array.isArray(x.egress_allow) || x.egress_allow.length === 0) errs.push("egress_allow required: the hosts this source may reach");
  else errs.push(...validateHostPatterns(x.egress_allow).map((e) => e.replace(/^egress\.allow/, "egress_allow")));
  for (const k of ["items_path", "id_path"] as const) if (x[k] !== undefined && (typeof x[k] !== "string" || !PATH_RE.test(x[k]!))) errs.push(`${k} must look like data.items`);
  if (x.max_items !== undefined && (!Number.isInteger(x.max_items) || x.max_items < 1 || x.max_items > SOURCE_LIMITS.maxItems)) errs.push(`max_items must be 1..${SOURCE_LIMITS.maxItems}`);
  if (x.headers !== undefined && (typeof x.headers !== "object" || Array.isArray(x.headers))) errs.push("headers must be an object");
  try { checkTemplates({ url: x.url, headers: x.headers }); } catch (e) { errs.push((e as Error).message); }
  return errs;
}

/** An item as the bytes of its event. One nested too deeply to be written back would fail the whole poll on every retry,
 *  so only that item is written with its depth bounded. */
function itemText(item: unknown): string {
  try { return JSON.stringify(item); } catch { return JSON.stringify(boundDepth(item)); }
}

export class Sources {
  db: DatabaseSync; audit: Audit; ingress: Ingress; now: () => number;
  secrets: { get(name: string, consumer: { workflow?: string; pack?: string }): string | undefined };
  fetcher: typeof safeFetch; allowPrivate: boolean;
  inflight = new Set<string>();
  constructor(o: { db: DatabaseSync; audit: Audit; ingress: Ingress; secrets: Sources["secrets"]; now?: () => number; fetcher?: typeof safeFetch; allowPrivate?: boolean }) {
    this.db = o.db; this.audit = o.audit; this.ingress = o.ingress; this.secrets = o.secrets; this.now = o.now ?? Date.now; this.fetcher = o.fetcher ?? safeFetch; this.allowPrivate = !!o.allowPrivate;
    o.db.exec("CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, hook_id TEXT NOT NULL, def_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, next_at INTEGER NOT NULL, fails INTEGER NOT NULL DEFAULT 0, last_status TEXT, created_at INTEGER NOT NULL)");
  }

  create(def: SourceDef, by = "operator"): { ok: boolean; errors: string[]; id?: string; hook_id?: string } {
    const errors = validateSource(def);
    if (errors.length) return { ok: false, errors };
    const sid = `src_${randomBytes(8).toString("hex")}`, hid = `hk_${randomBytes(8).toString("hex")}`;
    this.db.prepare("INSERT INTO hooks(id,name,auth,secret_sealed,enabled,rate_per_min,max_body,idempotency_path,created_at) VALUES(?,?,?,?,0,?,?,?,?)").run(hid, `source: ${def.name}`.slice(0, 80), "none", null, 100_000, 1_048_576, null, this.now());
    this.db.prepare("INSERT INTO sources(id,hook_id,def_json,enabled,next_at,created_at) VALUES(?,?,?,?,?,?)").run(sid, hid, JSON.stringify(def), 1, this.now(), this.now());
    this.audit.append(`human:${by.replace(/[|\x00-\x1f\x7f]/g, "_").slice(0, 60) || "operator"}`, "source.created", { source: sid, hook: hid, url_host: new URL(def.url.replace(/\{\{[^{}]*\}\}/g, "x")).host, interval_s: def.interval_s });
    return { ok: true, errors: [], id: sid, hook_id: hid };
  }

  /** Poll every due source once. Returns per-source outcomes (tests await it; the heartbeat fires and forgets). */
  async poll(): Promise<{ source: string; status: string; new_events: number }[]> {
    const due = this.db.prepare("SELECT * FROM sources WHERE enabled=1 AND next_at <= ?").all(this.now()) as SourceRow[];
    return Promise.all(due.filter((s) => !this.inflight.has(s.id)).map((s) => this.pollOne(s)));
  }

  private async pollOne(s: SourceRow): Promise<{ source: string; status: string; new_events: number }> {
    this.inflight.add(s.id);
    const def = JSON.parse(s.def_json) as SourceDef;
    const used: string[] = [];
    let status = "ok", fresh = 0;
    try {
      const c = { scope: {}, refs: new Set<string>(), secretsOk: true, onSecret: (n: string) => { const v = this.secrets.get(n, { workflow: `source:${s.id}` }); if (v === undefined) throw new ExprError(`unknown secret ${n}`); used.push(v); return v; } };
      const url = String(resolve(def.url, c));
      const headers = Object.fromEntries(Object.entries((resolve(def.headers ?? {}, c) as Record<string, unknown>)).map(([k, v]) => [k, String(v)]));
      const r = await this.fetcher(url, { method: "GET", headers: { accept: "application/json", ...headers }, timeoutMs: 15_000, allowHosts: def.egress_allow, allowPrivate: this.allowPrivate });
      if (r.status < 200 || r.status >= 300) throw new Error(`http ${r.status}`);
      let body: unknown;
      try { body = parseJsonExact(r.body.toString("utf8")); } catch { throw new Error("response is not JSON"); }
      const list = def.items_path ? dig(body, def.items_path) : body;
      const items = (Array.isArray(list) ? list : [list]).slice(0, Math.min(def.max_items ?? 100, SOURCE_LIMITS.maxItems));
      const hook = this.ingress.hook(s.hook_id)!;
      for (const item of items) {
        const key = def.id_path ? dig(item, def.id_path) : undefined;
        const out = this.ingress.ingest(hook, { method: "POLL", contentType: "application/json", query: {}, headers: key === undefined ? {} : { "idempotency-key": `${s.id}:${String(key)}` }, body: Buffer.from(itemText(item)), authReason: "source", source: `source:${s.id}` });
        if (!out.duplicate) fresh++;
      }
      this.db.prepare("UPDATE sources SET next_at=?, fails=0, last_status=? WHERE id=?").run(this.now() + def.interval_s * 1000, `ok: ${items.length} items, ${fresh} new`, s.id);
    } catch (e) {
      status = maskText((e as Error).message, used);
      const backoff = Math.min(def.interval_s * 2 ** (s.fails + 1), SOURCE_LIMITS.maxBackoffS);
      this.db.prepare("UPDATE sources SET next_at=?, fails=fails+1, last_status=? WHERE id=?").run(this.now() + backoff * 1000, `error: ${status}`.slice(0, 500), s.id);
      this.audit.append("source", "source.failed", { source: s.id, error: status.slice(0, 300), retry_in_s: backoff });
    } finally { this.inflight.delete(s.id); }
    return { source: s.id, status, new_events: fresh };
  }
}
