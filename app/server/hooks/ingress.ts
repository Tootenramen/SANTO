// The universal webhook listener. POST (or PUT/PATCH) anything to /hook/<id>; it is authenticated, stored RAW and
// immutable, its payload shape is learned, and every enabled workflow whose trigger matches starts a run.
// Runs on its OWN port so the admin API/UI can stay loopback-only while ingress is exposed.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { redactBody, redactFields } from "./fieldredact.ts";
import { envelopeRedactPaths, openEnvelope } from "./envelope.ts";
import { handleTaskRequest } from "./taskpage.ts";
import { parseEmail } from "./mime.ts";
import { parseJsonExact } from "./exact_json.ts";
import { validate } from "../packs/schema.ts";
import type { Schema } from "../packs/schema.ts";
import { createHash } from "node:crypto";
import { Audit, id } from "../store/db.ts";
import { open } from "../security/secrets.ts";
import { verify, SCHEME_HEADERS } from "../security/signature.ts";
import type { AuthMode } from "../security/signature.ts";
import type { Engine, EventScope } from "../engine/engine.ts";
import { clientIdentity, transportHeaders } from "../security/tls.ts";

export type Hook = { id: string; name: string; auth: AuthMode; secret_sealed: string | null; enabled: number; rate_per_min: number; max_body: number; idempotency_path: string | null; shape_json: string; dedup_path?: string | null; dedup_window_s?: number | null; redact_paths?: string | null; prev_secret_sealed?: string | null; prev_until?: number | null; form_json?: string | null; authserv_id?: string | null; canary?: number };

const DROP_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie", "x-santo-signature", "x-hub-signature-256", "x-hub-signature", "stripe-signature", "x-slack-signature"]);
/** Failed-auth budget per hook per source address, and full audit rows per noisy action per hook per minute. */
export const AUTH_FAILS_PER_MIN = 30;
export const NOISE_ROWS = 5;
const IDEM_HEADERS =["idempotency-key", "x-idempotency-key", "x-github-delivery"];

export function safeHeaders(h: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h).slice(0, 60)) {
    const key = k.toLowerCase();
    if (DROP_HEADERS.has(key) || v === undefined) continue;
    out[key] = (Array.isArray(v) ? v.join(", ") : v).slice(0, 500);
  }
  return out;
}

/** Levels of nesting the parsed body keeps. Real events use a handful; from a few thousand, writing the run overflows the
 *  stack, and a sender chooses the depth at two bytes a level. */
export const MAX_BODY_DEPTH = 100;
const FLAT_CHARS = 200_000;

/** The keys and values under `v`, in the order written, as one line. No recursion. */
function flatten(v: unknown): string {
  const words: string[] = [], todo: unknown[] = [v];
  let size = 0;
  while (todo.length && size < FLAT_CHARS) {
    const x = todo.pop();
    if (x && typeof x === "object") {
      const entries = Object.entries(x);
      for (let i = entries.length - 1; i >= 0; i--) { todo.push(entries[i]![1]); if (!Array.isArray(x)) todo.push(entries[i]![0]); }
    } else { const word = String(x); words.push(word); size += word.length + 1; }
  }
  return `[nested more than ${MAX_BODY_DEPTH} levels, flattened${todo.length ? " and cut" : ""}] ${words.join(" ")}`.slice(0, FLAT_CHARS);
}

/** Replace every object or list below the depth limit with its text. The event is kept and every workflow still sees it;
 *  the raw bytes are not touched. Changes `root`, which the caller has just parsed. */
export function boundDepth(root: unknown): unknown {
  const todo: [unknown, number][] = [[root, 1]];
  while (todo.length) {
    const [v, depth] = todo.pop()!;
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      if (!o[k] || typeof o[k] !== "object") continue;
      if (depth >= MAX_BODY_DEPTH) o[k] = flatten(o[k]);
      else todo.push([o[k], depth + 1]);
    }
  }
  return root;
}

export function parseBody(contentType: string, buf: Buffer, opts: { authservId?: string | null } = {}): unknown {
  const ct = contentType.toLowerCase();
  // PAR-8: raw mail (inbound-mail services POST message/rfc822) becomes {from, to, subject, text, html, urls, attachments, auth}.
  if (ct.startsWith("message/rfc822")) return { email: parseEmail(buf, opts) };
  const text = buf.toString("utf8");
  if (ct.includes("json") || /^\s*[[{]/.test(text)) { try { return openEnvelope(boundDepth(parseJsonExact(text))); } catch { /* fall through */ } }
  if (ct.includes("x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(text));
  if (!text.includes("�") && !text.includes("\0")) return { text: text.slice(0, 200_000) };
  return { binary: true, bytes: buf.length };
}

type Shape = Record<string, string[]>;
/** Paths kept in a hook's learned shape. A full shape never changes again, so the walk stops there: a 1 MiB body costs no more than a small one. */
export const SHAPE_MAX_PATHS = 300;
/** Longest path kept. Each child path repeats its parents' keys: one 200 KB key over 298 children made a 60 MB shape. */
export const SHAPE_MAX_PATH_CHARS = 256;
export function inferShape(v: unknown, into: Shape = {}): Shape {
  // A shape stored before the length cap is repaired by the next event (the slack is for the "[]" an array path adds).
  for (const k of Object.keys(into)) if (k.length > SHAPE_MAX_PATH_CHARS + 16) delete into[k];
  let paths = Object.keys(into).length; // counted once: recounting at every node took 898 ms on a 90k-key body
  const walk = (node: unknown, path: string, depth: number): void => {
    if (paths >= SHAPE_MAX_PATHS) return;
    const t = node === null ? "null" : Array.isArray(node) ? "array" : typeof node;
    if (!Object.hasOwn(into, path)) { into[path] = []; paths++; }
    if (!into[path]!.includes(t)) into[path]!.push(t);
    if (depth >= 6) return;
    if (Array.isArray(node)) node.slice(0, 3).forEach((x) => walk(x, `${path}[]`, depth + 1));
    else if (node && typeof node === "object") {
      const o = node as Record<string, unknown>;
      for (const k of Object.keys(o)) { if (paths >= SHAPE_MAX_PATHS) break; if (path.length + 1 + k.length <= SHAPE_MAX_PATH_CHARS) walk(o[k], `${path}.${k}`, depth + 1); }
    }
  };
  walk(v, "$", 0);
  return into;
}

function dig(v: unknown, path: string): unknown {
  let cur = v;
  for (const k of path.split(".")) { if (cur && typeof cur === "object" && Object.hasOwn(cur, k)) cur = (cur as Record<string, unknown>)[k]; else return undefined; }
  return cur;
}

export type IngestParts = { method: string; contentType: string; query: Record<string, string>; headers: Record<string, string | string[] | undefined>; body: Buffer; authReason: string; source: string; client?: { cn: string; fingerprint256: string; issuer_cn: string } | null };

/** What a hook has refused since the server started: for the person who pointed a tool at it and sees nothing arrive.
 *  Held in memory only (a refused request stores nothing); the reason is one of this file's or verify()'s own words. */
export type Refusals = { count: number; first_at: number; last_at: number; status: number; reason: string };

export class Ingress {
  private refusals = new Map<string, Refusals>(); // keyed by existing hook ids only, so a sprayed path adds nothing
  private refused(hid: string, status: number, reason: string) {
    const at = this.now(), was = this.refusals.get(hid);
    this.refusals.set(hid, { count: (was?.count ?? 0) + 1, first_at: was?.first_at ?? at, last_at: at, status, reason });
  }
  refusalsOf(hid: string): Refusals | undefined { const r = this.refusals.get(hid); return r && { ...r }; }
  db: DatabaseSync; audit: Audit; engine: Engine; key: Buffer; now: () => number;
  buckets = new Map<string, { tokens: number; at: number }>();
  failBuckets = new Map<string, { tokens: number; at: number }>();
  noise = new Map<string, { minute: number; count: number; suppressed: number }>();
  /** Called once per canary-hook hit that was audited in full (the app opens a critical case). Must not throw. */
  onCanaryHit?: (e: { hook: string; source: string; method: string; user_agent: string }) => void;
  constructor(o: { db: DatabaseSync; audit: Audit; engine: Engine; key: Buffer; now?: () => number }) {
    this.db = o.db; this.audit = o.audit; this.engine = o.engine; this.key = o.key; this.now = o.now ?? Date.now;
  }

  hook(idv: string): Hook | undefined { return this.db.prepare("SELECT * FROM hooks WHERE id=?").get(idv) as Hook | undefined; }

  private allow(h: Hook): boolean { return this.take(this.buckets, h.id, h.rate_per_min); }

  /** Token bucket refilled continuously at `perMin`. `peek` refills and reports; `take` also spends one token. */
  private peek(map: Map<string, { tokens: number; at: number }>, key: string, perMin: number): number {
    const t = this.now();
    const b = map.get(key) ?? { tokens: perMin, at: t };
    b.tokens = Math.min(perMin, b.tokens + ((t - b.at) / 60_000) * perMin);
    b.at = t;
    map.set(key, b);
    if (map.size > 50_000) map.delete(map.keys().next().value!); // bounded memory under a spray of addresses
    return b.tokens;
  }
  private take(map: Map<string, { tokens: number; at: number }>, key: string, perMin: number): boolean {
    if (this.peek(map, key, perMin) < 1) return false;
    map.get(key)!.tokens -= 1;
    return true;
  }

  /**
   * Audit a refusal without letting a flood flood the audit chain: the first NOISE_ROWS per action per hook per minute
   * are written in full; the rest are counted and written as ONE `<action>.rollup` row when the minute turns (or on flush).
   */
  private noisy(action: string, hookId: string, data: Record<string, unknown>) {
    const minute = Math.floor(this.now() / 60_000);
    const k = `${action}|${hookId}`;
    let s = this.noise.get(k);
    if (!s || s.minute !== minute) { if (s) this.rollup(action, hookId, s); s = { minute, count: 0, suppressed: 0 }; this.noise.set(k, s); }
    if (++s.count <= NOISE_ROWS) { this.audit.append("ingress", action, data); return true; }
    s.suppressed++;
    return false;
  }
  private rollup(action: string, hookId: string, s: { minute: number; suppressed: number }) {
    if (s.suppressed) this.audit.append("ingress", `${action}.rollup`, { hook: hookId, minute_start: s.minute * 60_000, suppressed: s.suppressed });
    s.suppressed = 0;
  }
  /** Write pending rollups for minutes that have ended. Called from the app heartbeat. */
  flush() {
    const minute = Math.floor(this.now() / 60_000);
    for (const [k, s] of this.noise) if (s.minute < minute) { const i = k.indexOf("|"); this.rollup(k.slice(0, i), k.slice(i + 1), s); this.noise.delete(k); }
  }

  /** Store the event and start matching workflows. Used by the listener and by operator test/replay. */
  ingest(h: Hook, p: IngestParts): { event_id: string; runs: string[]; duplicate: boolean; deduplicated_of?: string } {
    const s = this.store(h, p);
    if (s.duplicate) return { event_id: s.event_id, runs: [], duplicate: true };
    // Dedup window (CORE-6): a repeat of the same alert key within the window is stored (raw events are kept) but starts no runs.
    if (s.dedupKey && h.dedup_window_s) {
      const prior = this.db.prepare("SELECT id FROM events WHERE hook_id=? AND dedup_key=? AND received_at >= ? AND id != ? ORDER BY seq DESC LIMIT 1").get(h.id, s.dedupKey, this.now() - h.dedup_window_s * 1000, s.event_id) as { id: string } | undefined;
      if (prior) { this.audit.append("ingress", "event.deduplicated", { event: s.event_id, of: prior.id, hook: h.id }); return { event_id: s.event_id, runs: [], duplicate: false, deduplicated_of: prior.id }; }
    }
    return { event_id: s.event_id, runs: this.engine.onEvent(s.scope!), duplicate: false };
  }

  /** Store an event (raw, immutable, deduplicated, shape learned) WITHOUT starting runs. The scheduler uses this directly. */
  store(h: Hook, p: IngestParts): { event_id: string; duplicate: boolean; scope?: EventScope; dedupKey?: string } {
    // CORE-6 redaction before storage: configured fields never reach disk; idempotency and dedup keys read the redacted body.
    const paths = h.redact_paths ? (JSON.parse(h.redact_paths) as string[]) : [];
    const red = paths.length ? redactBody(p.contentType, p.body, envelopeRedactPaths(p.body, paths)) : undefined;
    // The query string is covered too (?api_key=... must not survive either).
    const rq = paths.length ? redactFields(p.query, paths) : undefined;
    if (red) p = { ...p, body: red.body };
    if (rq?.count) p = { ...p, query: rq.value as Record<string, string> };
    const sha = createHash("sha256").update(p.body).digest("hex");
    const parsed = red ? openEnvelope(boundDepth(red.parsed)) : parseBody(p.contentType, p.body, { authservId: h.authserv_id });
    let idem: string | null = null;
    for (const n of IDEM_HEADERS) { const v = p.headers[n]; if (typeof v === "string" && v) { idem = v.slice(0, 200); break; } }
    if (!idem && h.idempotency_path) { const v = dig(parsed, h.idempotency_path); if (typeof v === "string" || typeof v === "number") idem = String(v).slice(0, 200); }
    if (idem) {
      const dup = this.db.prepare("SELECT id FROM events WHERE hook_id=? AND idempotency_key=?").get(h.id, idem) as { id: string } | undefined;
      if (dup) return { event_id: dup.id, duplicate: true };
    }
    const eid = id("evt");
    const dk = h.dedup_path ? dig(parsed, h.dedup_path) : undefined;
    const dedupKey = typeof dk === "string" || typeof dk === "number" ? String(dk).slice(0, 200) : null;
    // Headers too (x-api-key and friends); names are lowercase. The idempotency key above is a dedup id, not redacted.
    const rh = paths.length ? redactFields(safeHeaders(p.headers), paths) : undefined;
    const headers = rh ? (rh.value as ReturnType<typeof safeHeaders>) : safeHeaders(p.headers);
    const shape = JSON.parse(h.shape_json) as Shape;
    inferShape(parsed, shape);
    // One transaction (one fsync): the event, its learned shape and its audit row land together or not at all.
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("INSERT INTO events(id,hook_id,received_at,method,content_type,query_json,headers_json,body,body_sha256,idempotency_key,auth_reason,source,dedup_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(eid, h.id, this.now(), p.method, p.contentType.slice(0, 200), JSON.stringify(p.query), JSON.stringify(headers), p.body, sha, idem, p.authReason, p.source, dedupKey);
      this.db.prepare("UPDATE hooks SET shape_json=? WHERE id=?").run(JSON.stringify(shape), h.id);
      this.audit.append("ingress", "event.received", { event: eid, hook: h.id, sha256: sha, bytes: p.body.length, auth: p.authReason, source: p.source, client_cert: p.client ?? undefined, redacted: red ? { fields: red.count + (rq?.count ?? 0) + (rh?.count ?? 0), body_dropped: red.dropped || undefined } : undefined });
      this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
    const scope: EventScope = { id: eid, hook: h.id, method: p.method, content_type: p.contentType, received_at: this.now(), headers, query: p.query, body: parsed, raw_sha256: sha };
    return { event_id: eid, duplicate: false, scope, dedupKey: dedupKey ?? undefined };
  }

  /** Build the engine scope for a stored event (replay). */
  scopeOf(eventId: string): EventScope | undefined {
    const r = this.db.prepare("SELECT * FROM events WHERE id=?").get(eventId) as Record<string, unknown> | undefined;
    if (!r) return undefined;
    const body = Buffer.from(r.body as Uint8Array);
    return { id: r.id as string, hook: r.hook_id as string, method: r.method as string, content_type: (r.content_type as string) ?? "", received_at: r.received_at as number,
      headers: JSON.parse((r.headers_json as string) ?? "{}"), query: JSON.parse((r.query_json as string) ?? "{}"), body: parseBody((r.content_type as string) ?? "", body, { authservId: this.hook(r.hook_id as string)?.authserv_id }), raw_sha256: r.body_sha256 as string };
  }

  /** PAR-9: what /form/<hook> shows. Same authentication as posting to the hook (none, or the bearer key from the link). */
  formView(hid: string, headers: IncomingMessage["headers"]): { title: string; description: string; form: Schema; hook: string } | undefined {
    const h = this.hook(hid);
    if (!h || !h.enabled || !h.form_json) return undefined;
    const secret = h.secret_sealed ? open(this.key, h.secret_sealed) : "";
    if (!verify(h.auth, secret, Buffer.alloc(0), headers, this.now()).ok) return undefined;
    const f = JSON.parse(h.form_json) as { title: string; description: string; schema: Schema };
    return { title: f.title, description: f.description, form: f.schema, hook: h.id };
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (code: number, obj: unknown) => { res.writeHead(code, { "content-type": "application/json", "x-content-type-options": "nosniff", "cache-control": "no-store", ...transportHeaders(req) }); res.end(JSON.stringify(obj)); };
    let u: URL;
    try { u = new URL(req.url ?? "/", "http://x"); } catch { return send(400, { error: "bad_request" }); }
    // PAR-9 end-user task pages share the public port; a bad token is charged to the same per-address failure budget.
    const tip = String(req.socket.remoteAddress ?? "?");
    if (await handleTaskRequest(req, res, u.pathname, tip, { view: (i, t) => this.engine.viewTask(i, t), answer: (i, t, a) => this.engine.answerTask(i, t, a),
      formView: (hid, headers) => this.formView(hid, headers),
      allowed: (ip) => this.peek(this.failBuckets, `task|${ip}`, AUTH_FAILS_PER_MIN) >= 1, fail: (ip) => { this.take(this.failBuckets, `task|${ip}`, AUTH_FAILS_PER_MIN); this.noisy("task.rejected", "task", { ip }); } })) return;
    const m = /^\/hook\/([a-z0-9_]{1,40})\/?$/.exec(u.pathname);
    if (!m) return send(404, { error: "not_found" });
    if (!["POST", "PUT", "PATCH"].includes(req.method ?? "")) return send(405, { error: "method_not_allowed" });
    const h = this.hook(m[1]!);
    // Canary hook: a decoy URL nothing legitimate calls. Answer exactly like an unknown hook (body unread, nothing stored),
    // audit who knocked (never the body; throttled like other noisy rows) and let the app open a case.
    if (h?.canary) {
      const e = { hook: h.id, source: String(req.socket.remoteAddress ?? "?"), method: String(req.method ?? "?"), user_agent: String(req.headers["user-agent"] ?? "").slice(0, 200) };
      if (this.noisy("hook.canary_hit", h.id, { ...e, bytes: Number(req.headers["content-length"] ?? 0) || 0 })) { try { this.onCanaryHit?.(e); } catch { /* never affects the answer */ } }
      return send(404, { error: "not_found" });
    }
    if (!h) return send(404, { error: "not_found" });
    if (!h.enabled) { this.refused(h.id, 404, "hook-disabled"); return send(404, { error: "not_found" }); }
    const ip = String(req.socket.remoteAddress ?? "?");
    const failKey = `${h.id}|${ip}`;
    // QA-10: the failure budget throttles FAILURES only. A correctly signed delivery is accepted even from an address that is
    // being flooded with forgeries (behind a proxy every sender shares one address); the check happens after verify() below.
    const throttled = this.peek(this.failBuckets, failKey, AUTH_FAILS_PER_MIN) < 1;
    // Cheap pre-check (security): a request WITHOUT the scheme's header cannot authenticate, and a real sender always sends
    // it, so it is refused before the body is read (blind floods cost nothing; QA-10 still holds for real deliveries).
    // The header list lives next to verify() (signature.ts SCHEME_HEADERS) so the two cannot drift: santo accepts
    // x-santo-signature OR stripe-signature, so only a request carrying NONE of a scheme's headers is refused here.
    const need = SCHEME_HEADERS[h.auth] ?? [];
    if (need.length && !need.some((n) => req.headers[n])) {
      if (throttled) { this.refused(h.id, 429, "too-many-failures"); this.noisy("hook.auth_throttled", h.id, { hook: h.id, ip }); res.setHeader("retry-after", "60"); return send(429, { error: "too_many_failures" }); }
      this.take(this.failBuckets, failKey, AUTH_FAILS_PER_MIN); this.noisy("hook.rejected", h.id, { hook: h.id, reason: "missing-header", ip });
      this.refused(h.id, 401, "missing-header");
      return send(401, { error: "unauthorized" });
    }
    // Backpressure: when the run queue is full, refuse before reading or storing anything; senders retry.
    if (this.engine.saturated()) { this.refused(h.id, 429, "busy"); this.noisy("hook.backpressure", h.id, { hook: h.id, backlog: this.engine.backlog() }); res.setHeader("retry-after", "10"); return send(429, { error: "busy", retry_after_s: 10 }); }
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > h.max_body) { this.refused(h.id, 413, "too-large"); return send(413, { error: "too_large" }); }
    const chunks: Buffer[] = [];
    let n = 0;
    try {
      for await (const c of req) { n += (c as Buffer).length; if (n > h.max_body) { this.refused(h.id, 413, "too-large"); req.destroy(); return send(413, { error: "too_large" }); } chunks.push(c as Buffer); }
    } catch { return send(400, { error: "bad_request" }); }
    const body = Buffer.concat(chunks);
    const secret = h.secret_sealed ? open(this.key, h.secret_sealed) : "";
    let v = verify(h.auth, secret, body, req.headers, this.now());
    // SEC-15: during a rotation's grace window the previous secret still authenticates, and the event says so.
    if (!v.ok && h.prev_secret_sealed && (h.prev_until ?? 0) > this.now()) {
      const pv = verify(h.auth, open(this.key, h.prev_secret_sealed), body, req.headers, this.now());
      if (pv.ok) v = { ...pv, reason: "previous_secret" };
    }
    if (!v.ok && throttled) { this.refused(h.id, 429, "too-many-failures"); this.noisy("hook.auth_throttled", h.id, { hook: h.id, ip }); res.setHeader("retry-after", "60"); return send(429, { error: "too_many_failures" }); }
    if (!v.ok) { this.refused(h.id, 401, v.reason); this.take(this.failBuckets, failKey, AUTH_FAILS_PER_MIN); this.noisy("hook.rejected", h.id, { hook: h.id, reason: v.reason, ip }); return send(401, { error: "unauthorized" }); }
    // The hook's rate budget is charged only by AUTHENTICATED requests: forged traffic cannot starve the real sender.
    if (!this.allow(h)) { this.refused(h.id, 429, "rate-limited"); this.noisy("hook.rate_limited", h.id, { hook: h.id }); res.setHeader("retry-after", "5"); return send(429, { error: "rate_limited" }); }
    // PAR-9: a hook with a form accepts only bodies that validate against it (closed schema); a refused body stores nothing.
    if (h.form_json) {
      const schema = (JSON.parse(h.form_json) as { schema: Schema }).schema;
      let v: unknown;
      // Read as the stored event will be: a number too large to hold exactly is text to the workflow, so the form judges text.
      try { v = parseJsonExact(body.toString("utf8")); } catch { this.refused(h.id, 422, "not-the-form"); return send(422, { error: "invalid", errors: ["body must be JSON"] }); }
      const errors = validate(v, { ...schema, additionalProperties: false }, "body");
      if (errors.length) { this.refused(h.id, 422, "not-the-form"); return send(422, { error: "invalid", errors: errors.slice(0, 20) }); }
    }
    const out = this.ingest(h, { method: req.method!, contentType: String(req.headers["content-type"] ?? ""), query: Object.fromEntries(u.searchParams), headers: req.headers, body, authReason: v.reason, source: "ingress", client: clientIdentity(req) });
    return send(out.duplicate ? 200 : 202, out);
  }
}
