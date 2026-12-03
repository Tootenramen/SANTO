// Wires the platform together. Everything takes injected dependencies (clock, AI provider, fetcher) so tests are hermetic.
import type { RunGate } from "./engine/run_gate.ts";
import { randomBytes, createHash, hkdfSync } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { openDb, Audit, id } from "./store/db.ts";
import { Cases } from "./store/cases.ts";
import { Tables } from "./store/tables.ts";
import { Tasks } from "./store/tasks.ts";
import { issueReceipt } from "./store/receipt.ts";
import { loadAuditKey, exportAudit } from "./security/auditexport.ts";
import type { AuditKey } from "./security/auditexport.ts";
import { Auth } from "./security/authz.ts";
import { loadMasterKey, open, seal } from "./security/secrets.ts";
import { Vault, SecretError } from "./security/vault.ts";
import type { Consumer, Scopes } from "./security/vault.ts";
import type { AuthMode } from "./security/signature.ts";
import { Engine, validateWorkflow, runScope } from "./engine/engine.ts";
import { evalExpr } from "./engine/expr.ts";
import { RoutedProvider } from "./ai/router.ts";
import { draftWorkflow, refGaps, yesNoGaps } from "./ai/author.ts";
import type { CallRecord, Route } from "./ai/router.ts";
import { loadLocalModels, createLocalProvider, LOCAL_SPECS, VERDE_PROVIDER_NAME } from "./ai/labase.ts";
import { makeAnaChat } from "./ana/chat.ts";
import type { Workflow } from "./engine/engine.ts";
import { Ingress } from "./hooks/ingress.ts";
import { Scheduler } from "./engine/scheduler.ts";
import { Sources } from "./hooks/sources.ts";
import { checkRedactPaths } from "./hooks/fieldredact.ts";
import { OfflineProvider, AnthropicProvider } from "./ai/provider.ts";
import type { AIProvider } from "./ai/provider.ts";
import type { safeFetch } from "./security/ssrf.ts";
import { PackRegistry, validatePack } from "./packs/packs.ts";
import type { PackConfig, ProvenancePolicy } from "./packs/packs.ts";
import type { TrustFile, Pins } from "./security/packsign.ts";
import { repin } from "./security/packsign.ts";
import { TemplateCatalog, readiness } from "./packs/templates.ts";
import { makeDrafted } from "./drafted.ts";
import type { Readiness } from "./packs/templates.ts";
import { validate, checkSchema } from "./packs/schema.ts";
import { generatePack } from "./packs/generate.ts";
import type { Example } from "./packs/generate.ts";
import { mockTest } from "./packs/mocktest.ts";
import type { Pack } from "./packs/packs.ts";

export const DEFAULT_PACKS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "packs");
export const DEFAULT_TEMPLATES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "templates");

export type AppOpts = { /** The real app only: an unset local-model config means Tools/santo_<name>.json when that server's token variable is set. */ autoLocalModels?: boolean; dataDir: string; /** One cap on executing runs, shared between apps. */ runGate?: RunGate; dbPath?: string; ai?: AIProvider; now?: () => number; fetcher?: typeof safeFetch; allowPrivate?: boolean; key?: Buffer; packsDir?: string; templatesDir?: string; publicUrl?: string; allowUnsignedPacks?: boolean; maxConcurrent?: number; maxBacklog?: number; sleep?: (ms: number) => Promise<void>; rand?: () => number };

/**
 * The app's secret surface, backed by the security lane's Vault (versions, rotation with grace, scopes, usage audit).
 * `get` takes the consumer (the workflow, or the pack) so scopes are enforced and every use is audited.
 */
export class SecretStore {
  vault: Vault;
  constructor(vault: Vault) { this.vault = vault; }
  set(name: string, value: string, scopes?: Scopes) { this.vault.set(name, value, scopes); }
  /** The current value for a consumer; undefined when no such secret; throws (and audits) when out of scope. */
  get(name: string, consumer: Consumer): string | undefined {
    try { return this.vault.get(name, consumer).value; } catch (e) { if (e instanceof SecretError && e.code === "not_found") return undefined; throw e; }
  }
  names(): string[] { return this.vault.list().map((r) => r.name); }
  /** One-time move of v1 rows (the `secrets` table) into the vault; the v1 sealed copy is removed once moved. */
  migrateV1(db: DatabaseSync, key: Buffer): number {
    const rows = db.prepare("SELECT name, sealed FROM secrets").all() as { name: string; sealed: string }[];
    const have = new Set(this.names());
    for (const r of rows) {
      if (!have.has(r.name)) this.vault.set(r.name, open(key, r.sealed), undefined, "system");
      db.prepare("DELETE FROM secrets WHERE name=?").run(r.name);
    }
    return rows.length;
  }
}

/** AI-8/AI-12: the paid route. A malformed daily budget refuses to start: a typo must never mean "no cap". */
export function anthropicRoute(env: NodeJS.ProcessEnv): Route {
  const raw = env.SANTO_AI_DAILY_BUDGET_USD?.trim();
  const budget = raw ? Number(raw) : undefined;
  if (budget !== undefined && !(Number.isFinite(budget) && budget >= 0)) throw new Error("SANTO_AI_DAILY_BUDGET_USD must be a number >= 0");
  return { provider: new AnthropicProvider({ apiKey: env.ANTHROPIC_API_KEY ?? "", model: env.SANTO_MODEL }), timeout_ms: 60_000, ...(budget === undefined ? {} : { daily_budget_usd: budget }) };
}

export function createApp(o: AppOpts) {
  mkdirSync(o.dataDir, { recursive: true });
  const key = o.key ?? loadMasterKey(o.dataDir);
  const db = openDb(o.dbPath ?? join(o.dataDir, "santo.db"));
  const audit = new Audit(db);
  const secrets = new SecretStore(new Vault(db, key, audit, o.now));
  const migrated = secrets.migrateV1(db, key);
  if (migrated) audit.append("system", "secrets.migrated", { count: migrated, to: "vault" });
  // AI-4: every model call is costed per run. With a real provider, an outage or timeout degrades to the offline heuristic
  // provider (circuit breaker per provider) instead of failing runs.
  const recordCost = (r: CallRecord) => {
    if (r.skipped) return;
    db.prepare("INSERT INTO run_costs(run_id,provider,model,ok,ms,input_tokens,output_tokens,cost_usd,estimated,at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(runScope.getStore()?.run ?? null, r.provider, r.model ?? null, r.ok ? 1 : 0, Math.round(r.ms), r.input_tokens, r.output_tokens, r.cost_usd, r.estimated ? 1 : 0, r.at);
  };
  // AI-8: what a provider has been billed since the start of the UTC day, so a restart does not reset its daily budget.
  const spentSince = (provider: string, since: number) => (db.prepare("SELECT COALESCE(SUM(cost_usd),0) AS usd FROM run_costs WHERE provider=? AND at>=?").get(provider, since) as { usd: number }).usd;
  let ai: AIProvider = o.ai ?? new OfflineProvider();
  // Local models (LABASE on the operator's network, then VERDE on this machine; server/ai/labase.ts) are tried first and
  // the old routes stay behind them. Off unless a config enables them: with none, same behaviour as before.
  const local = o.ai ? null : loadLocalModels(process.env, { autoDefaults: !!o.autoLocalModels });
  const localModels = (local?.enabled ?? []).map((n) => LOCAL_SPECS[n].label);
  // A refused config must not fall through in silence: the operator asked for local, and the next route may be hosted.
  if (local?.problems.length) {
    const problems = local.problems.join("; ").slice(0, 500);
    const refused = (Object.keys(LOCAL_SPECS) as (keyof typeof LOCAL_SPECS)[]).filter((n) => local.loads[n].problems.length).map((n) => LOCAL_SPECS[n].label);
    const goes = localModels.length ? `AI goes to ${localModels.join(", then ")}` : process.env.ANTHROPIC_API_KEY ? "AI goes to the HOSTED provider" : "AI stays on the offline analyst";
    console.warn(`${refused.join(" and ")} ${refused.length > 1 ? "are" : "is"} not in use (${goes}): ${problems}`);
    audit.append("system", "ai.labase_refused", { problems, hosted_fallback: !!process.env.ANTHROPIC_API_KEY });
  }
  if (!o.ai && (process.env.ANTHROPIC_API_KEY || local?.enabled.length)) {
    const fallbacks: Route[] = process.env.ANTHROPIC_API_KEY
      ? [anthropicRoute(process.env), { provider: new OfflineProvider() }]
      : [{ provider: new OfflineProvider() }];
    // Workflow triage tries VERDE first when it is on; everything else keeps the list's order (LABASE first).
    ai = new RoutedProvider(local!.routes(fallbacks), { onCall: recordCost, now: o.now, spentSince, triageFirst: local!.enabled.includes("verde") ? VERDE_PROVIDER_NAME : undefined });
  } else if (o.ai instanceof RoutedProvider) { o.ai.onCall ??= recordCost; o.ai.spentSince ??= spentSince; }
  const salt = key.toString("hex"); // pseudonymization salt: derived from the master key, never exported
  // A7: pack provenance. Trust list = <dataDir>/pack_trust.json (operator-managed), pins = <dataDir>/pack_pins.json (first trusted
  // load). Signed packs must verify; unsigned packs load unless SANTO_ALLOW_UNSIGNED_PACKS=0 (the default is a Director decision).
  const trustFile = join(o.dataDir, "pack_trust.json"), pinsFile = join(o.dataDir, "pack_pins.json");
  const readJson = <T,>(f: string, d: T): T => { try { return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as T) : d; } catch { return d; } };
  const policy: ProvenancePolicy = {
    trust: readJson<TrustFile>(trustFile, { publishers: {} }),
    pins: { get: () => readJson<Pins>(pinsFile, {}), set: (p) => { writeFileSync(pinsFile, JSON.stringify(p, null, 2)); audit.append("system", "packs.pinned", { pins: p }); } },
    allowUnsigned: (o.allowUnsignedPacks ?? process.env.SANTO_ALLOW_UNSIGNED_PACKS !== "0"),
  };
  /** A7: accept a pack's new signing key (after a legitimate rotation). Admin-only, audited, then the library reloads. */
  function repinPack(packId: string, kid: string, by: string) {
    if (!/^[a-z0-9_]{1,40}$/.test(packId) || !/^[a-f0-9]{16}$/.test(kid)) throw new Error("pack id or kid malformed");
    const before = policy.pins.get()[packId] ?? null;
    writeFileSync(pinsFile, JSON.stringify(repin(policy.pins.get(), packId, kid), null, 2));
    audit.append(`user:${by}`, "pack.repinned", { pack: packId, from: before, to: kid });
    const r = packs.reload();
    return { ok: true, loaded: r.packs.some((p) => p.id === packId), errors: r.errors.filter((e) => e.file.startsWith(packId)) };
  }
  const packs = new PackRegistry(o.packsDir ?? DEFAULT_PACKS_DIR, (r) => audit.append("system", "packs.loaded", {
    packs: r.packs.map((p) => ({ id: p.id, version: p.version, sha256: p.sha256, provenance: p.provenance?.status })), rejected: r.errors.map((e) => ({ file: e.file, errors: e.errors.slice(0, 5) })),
  }), policy, join(o.dataDir, "installed_packs"));
  const packConfig = (pid: string): PackConfig | undefined => {
    const r = db.prepare("SELECT json FROM pack_configs WHERE pack_id=?").get(pid) as { json: string } | undefined;
    return r ? JSON.parse(r.json) as PackConfig : undefined;
  };
  const templates = new TemplateCatalog(o.templatesDir ?? DEFAULT_TEMPLATES_DIR);
  const cases = new Cases(db, audit, o.now);
  // Canary secrets (security, 6ddc89e): a decoy was read, so someone is using credentials they should not have. Open a critical
  // case. The title names the consumer and run, NEVER the secret (which secrets are decoys stays invisible to viewers).
  secrets.vault.onCanary = (e) => {
    const who = e.consumer.workflow ? `workflow ${e.consumer.workflow}` : e.consumer.pack ? `pack ${e.consumer.pack}` : "an unknown consumer";
    const run = runScope.getStore()?.run;
    try { cases.create({ title: `Decoy secret used by ${who}`, severity: "critical", tags: ["canary", "credential-misuse"], run_id: run, actor: "system" }); } catch { /* the vault swallows too; the audit row already exists */ }
  };
  const tables = new Tables(db, audit, o.now);
  const tasks = new Tasks(db, audit, o.now);
  // PAR-9 task links point at the PUBLIC ingress (a tunnel or proxy in front of it): SANTO_PUBLIC_URL wins, else main.ts sets it.
  let publicUrl = o.publicUrl ?? process.env.SANTO_PUBLIC_URL ?? "";
  const setPublicUrl = (u: string) => { if (!o.publicUrl && !process.env.SANTO_PUBLIC_URL) publicUrl = u; };
  // PAR-5: run receipts are signed with the audit key (created in the data dir on first use, like the signed audit export).
  let akey: AuditKey | undefined;
  const receipt = (runId: string) => issueReceipt(db, runId, (akey ??= loadAuditKey(o.dataDir)), o.now?.() ?? Date.now());
  /** A9: the signed audit export (verifier/verify-audit.ts checks it offline). The export itself is then audited. */
  const auditExport = (by: string) => { const x = exportAudit(db, (akey ??= loadAuditKey(o.dataDir)), o.now?.() ?? Date.now()); audit.append(`user:${by}`, "audit.exported", { entries: x.entries.length, head_seq: x.checkpoint.seq }); return x; };
  const auth = new Auth(db, audit, o.now);
  const engine = new Engine({ db, audit, ai, salt, secrets, fetcher: o.fetcher, allowPrivate: o.allowPrivate, now: o.now, packs, packConfig, maxConcurrent: o.maxConcurrent, runGate: o.runGate, maxBacklog: o.maxBacklog, sleep: o.sleep, rand: o.rand, cases, tables, tasks, publicUrl: () => publicUrl,
    bindingKey: Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "santo.binding/1", 32)), // keyed approval-binding digests
    capKey: Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "santo.cap/1", 32)) }); // sealed task-link tokens in ctx_json
  const ingress = new Ingress({ db, audit, engine, key, now: o.now });
  // Canary hooks (security IDEAS #2b): someone found a planted decoy URL. Critical case; the hook id only (it is not a secret).
  ingress.onCanaryHit = (e) => { try { cases.create({ title: `Decoy webhook URL was called (${e.method} from ${e.source})`, severity: "critical", tags: ["canary", "recon"], actor: "system" }); } catch { /* audit row already exists */ } };
  const scheduler = new Scheduler({ db, audit, ingress, engine, now: o.now });
  /** One heartbeat: wake due wait timers, fire due schedules. main.ts calls it every second. */
  const sources = new Sources({ db, audit, ingress, secrets, now: o.now, fetcher: o.fetcher, allowPrivate: o.allowPrivate });
  const tick = () => { ingress.flush(); void sources.poll(); return { woke: engine.tick(), scheduled: scheduler.tick(), sla_breached: cases.checkSla() }; };

  /** `dedup_path` + `dedup_window_s` (CORE-6): repeats of the same key within the window are stored but start no runs. */
  function createHook(a: { name: string; auth?: AuthMode; rate_per_min?: number; max_body?: number; idempotency_path?: string; dedup_path?: string; dedup_window_s?: number; redact_paths?: string[]; canary?: boolean }): { id: string; secret?: string; url: string } {
    const auth = a.auth ?? "santo";
    if (!["santo", "github", "slack", "bearer", "none"].includes(auth)) throw new Error("bad auth mode");
    for (const p of [a.idempotency_path, a.dedup_path]) if (p !== undefined && (typeof p !== "string" || !/^[A-Za-z0-9_$-]{1,64}(\.[A-Za-z0-9_$-]{1,64}){0,7}$/.test(p))) throw new Error("paths look like alert.id (dot-separated keys)");
    if (a.dedup_window_s !== undefined && (!Number.isInteger(a.dedup_window_s) || a.dedup_window_s < 1 || a.dedup_window_s > 86_400)) throw new Error("dedup_window_s must be 1..86400");
    const re = checkRedactPaths(a.redact_paths);
    if (re.length) throw new Error(re[0]);
    const hid = id("hk");
    const secret = auth === "none" ? undefined : randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO hooks(id,name,auth,secret_sealed,rate_per_min,max_body,idempotency_path,created_at,dedup_path,dedup_window_s) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(hid, String(a.name).slice(0, 80), auth, secret ? seal(key, secret) : null, Math.min(Math.max(a.rate_per_min ?? 600, 1), 100_000), Math.min(Math.max(a.max_body ?? 1_048_576, 1024), 10_485_760), a.idempotency_path ?? null, Date.now(), a.dedup_path ?? null, a.dedup_window_s ?? null);
    if (a.redact_paths?.length) db.prepare("UPDATE hooks SET redact_paths=? WHERE id=?").run(JSON.stringify(a.redact_paths), hid);
    if (a.canary === true) db.prepare("UPDATE hooks SET canary=1 WHERE id=?").run(hid);
    audit.append("operator", "hook.created", { hook: hid, auth, dedup: a.dedup_path ? { path: a.dedup_path, window_s: a.dedup_window_s } : undefined, redact_paths: a.redact_paths?.length ? a.redact_paths : undefined });
    return { id: hid, secret, url: `/hook/${hid}` };
  }

  /**
   * PAR-9: give a hook a public form page (/form/<hook>) that starts runs. Only "none" (public) and "bearer" (the key travels in
   * the link's #k= fragment) hooks can carry one: a browser cannot compute an HMAC. Ingress then refuses any body that does not
   * validate against the form (closed schema), so the form is also the hook's input contract. null removes it.
   */
  function setHookAuthservId(hid: string, v: unknown, by: string) {
    if (!ingress.hook(hid)) throw new Error("no_such_hook");
    if (v !== null && (typeof v !== "string" || !/^[A-Za-z0-9._:\[\]-]{1,255}$/.test(v))) throw new Error("authserv_id must be a hostname-like string (1..255) or null");
    db.prepare("UPDATE hooks SET authserv_id=? WHERE id=?").run(v, hid);
    audit.append(`user:${by}`, "hook.authserv_set", { hook: hid, authserv_id: v });
    return { ok: true };
  }
  function setHookForm(hid: string, f: unknown, by: string) {
    const h = ingress.hook(hid);
    if (!h) throw new Error("no_such_hook");
    if (f === null) { db.prepare("UPDATE hooks SET form_json=NULL WHERE id=?").run(hid); audit.append(`user:${by}`, "hook.form_set", { hook: hid, form: null }); return { ok: true }; }
    const x = (f ?? {}) as { title?: unknown; description?: unknown; schema?: unknown };
    if (h.auth !== "none" && h.auth !== "bearer") throw new Error("a form needs a hook with auth none (public) or bearer (key in the link)");
    if (typeof x.title !== "string" || !x.title.trim() || x.title.length > 200) throw new Error("form.title must be 1..200 characters");
    if (x.description !== undefined && (typeof x.description !== "string" || x.description.length > 4000)) throw new Error("form.description must be at most 4000 characters");
    const se = checkSchema(x.schema, "form.schema");
    if (se.length) throw new Error(se[0]);
    if ((x.schema as { type?: unknown }).type !== "object") throw new Error("form.schema must be an object schema");
    const form = { title: x.title, description: x.description ?? "", schema: x.schema };
    db.prepare("UPDATE hooks SET form_json=? WHERE id=?").run(JSON.stringify(form), hid);
    audit.append(`user:${by}`, "hook.form_set", { hook: hid, title: x.title });
    return { ok: true, page: `/form/${hid}` };
  }

  /** Change which fields a hook redacts before storage (applies to events received from now on; stored events are immutable). */
  function setHookRedaction(hid: string, paths: unknown, by: string) {
    const re = checkRedactPaths(paths);
    if (re.length) throw new Error(re[0]);
    if (!ingress.hook(hid)) throw new Error("no_such_hook");
    const list = paths as string[];
    db.prepare("UPDATE hooks SET redact_paths=? WHERE id=?").run(list.length ? JSON.stringify(list) : null, hid);
    audit.append(`user:${by}`, "hook.redaction_set", { hook: hid, redact_paths: list });
  }

  /**
   * SEC-15: rotate with a grace window. The previous secret keeps authenticating for grace_s (default 24 h, max 7 d) so the
   * sender can be updated without dropping events; grace_s 0 revokes it at once (a leaked secret). Only one previous secret
   * is kept: rotating again inside a window ends the older one.
   */
  function rotateHookSecret(hid: string, graceS = 86_400, by = "operator"): { secret: string; previous_valid_until: number | null } {
    const h = ingress.hook(hid);
    if (!h || h.auth === "none") throw new Error("hook not found or has no secret");
    if (!Number.isInteger(graceS) || graceS < 0 || graceS > 7 * 86_400) throw new Error("grace_s must be an integer 0..604800");
    const secret = randomBytes(32).toString("base64url");
    const until = graceS > 0 && h.secret_sealed ? (o.now?.() ?? Date.now()) + graceS * 1000 : null;
    db.prepare("UPDATE hooks SET secret_sealed=?, prev_secret_sealed=?, prev_until=? WHERE id=?").run(seal(key, secret), until ? h.secret_sealed : null, until, hid);
    audit.append(by === "operator" ? "operator" : `user:${by}`, "hook.secret_rotated", { hook: hid, grace_s: graceS, previous_valid_until: until });
    return { secret, previous_valid_until: until };
  }

  /** Operator configuration for a pack: config values (validated against its config_schema) and an egress override. */
  function configurePack(pid: string, c: PackConfig): { ok: boolean; errors: string[] } {
    const p = packs.byId.get(pid);
    if (!p) return { ok: false, errors: [`no loaded pack "${pid}"`] };
    const errors: string[] = [];
    if (c.config !== undefined && (typeof c.config !== "object" || c.config === null || Array.isArray(c.config))) errors.push("config must be an object");
    else if (p.config_schema) errors.push(...validate({ ...(p.config ?? {}), ...(c.config ?? {}) }, p.config_schema, "config"));
    if (c.egress_hosts !== undefined && validatePack({ ...p, egress_hosts: c.egress_hosts }).some((e) => e.startsWith("egress_hosts"))) errors.push("egress_hosts must be an array of host or host:port");
    if (errors.length) return { ok: false, errors };
    db.prepare("INSERT INTO pack_configs(pack_id,json,updated_at) VALUES(?,?,?) ON CONFLICT(pack_id) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at")
      .run(pid, JSON.stringify({ config: c.config, egress_hosts: c.egress_hosts }), Date.now());
    audit.append("operator", "pack.configured", { pack: pid, config_keys: Object.keys(c.config ?? {}), egress_hosts: c.egress_hosts });
    return { ok: true, errors: [] };
  }

  /** CORE-2: simulate a saved workflow (by id) or an unsaved draft against a stored event. Sends nothing, persists nothing. */
  async function dryRun(workflow: string | unknown, eventId: string) {
    let wf: unknown = workflow;
    if (typeof workflow === "string") {
      const r = db.prepare("SELECT json FROM workflows WHERE id=?").get(workflow) as { json: string } | undefined;
      if (!r) return { ok: false as const, errors: [`no workflow "${workflow}"`] };
      wf = JSON.parse(r.json);
    }
    const errors = validateWorkflow(wf, packs);
    if (errors.length) return { ok: false as const, errors };
    const ev = ingress.scopeOf(eventId);
    if (!ev) return { ok: false as const, errors: [`no event "${eventId}"`] };
    return { ok: true as const, ...(await engine.dryRun(wf as Workflow, ev)) };
  }

  /** Validate and save a workflow. `by` is recorded as its last editor (separation of duties checks it at approval). */
  function saveWorkflow(w: unknown, by = "operator", o2: { enabled?: boolean } = {}): { ok: boolean; errors: string[]; version?: number } {
    const errors = validateWorkflow(w, packs);
    if (errors.length) return { ok: false, errors };
    const wf = w as Workflow;
    const json = JSON.stringify(wf);
    const cur = db.prepare("SELECT json,version FROM workflows WHERE id=?").get(wf.id) as { json: string; version: number } | undefined;
    if (cur && cur.json === json) return { ok: true, errors: [], version: cur.version };
    const version = (cur?.version ?? 0) + 1;
    db.prepare("INSERT INTO workflows(id,name,json,enabled,version,updated_at,updated_by) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, json=excluded.json, version=excluded.version, updated_at=excluded.updated_at, updated_by=excluded.updated_by")
      .run(wf.id, wf.name, json, o2.enabled === false ? 0 : 1, version, Date.now(), by); // a NEW workflow's enabled flag; updates keep theirs
    db.prepare("INSERT OR REPLACE INTO workflow_versions(workflow_id,version,json,saved_at,saved_by) VALUES(?,?,?,?,?)").run(wf.id, version, json, Date.now(), by);
    audit.append("operator", "workflow.saved", { workflow: wf.id, version, by });
    return { ok: true, errors: [], version };
  }

  /** Version history, newest first (definitions included, so the console can diff any two). */
  function workflowVersions(wid: string) {
    return (db.prepare("SELECT version, json, saved_at, saved_by FROM workflow_versions WHERE workflow_id=? ORDER BY version DESC LIMIT 200").all(wid) as { version: number; json: string; saved_at: number; saved_by: string | null }[])
      .map((v) => ({ version: v.version, saved_at: v.saved_at, saved_by: v.saved_by, workflow: JSON.parse(v.json) as unknown }));
  }

  /**
   * Roll back = save an old definition as a NEW version (history is append-only; nothing is rewritten). It goes through the
   * same validation and the readiness gate as any save, so a rollback to a version whose pack is gone cannot run.
   */
  function rollbackWorkflow(wid: string, toVersion: number, by: string) {
    const v = db.prepare("SELECT json FROM workflow_versions WHERE workflow_id=? AND version=?").get(wid, toVersion) as { json: string } | undefined;
    if (!v) return { ok: false as const, status: 404, error: "no such version" };
    const r = saveWorkflowGated(JSON.parse(v.json), by);
    if (!r.ok) return { ok: false as const, status: 422, error: "invalid", errors: r.errors };
    audit.append(`user:${by}`, "workflow.rolled_back", { workflow: wid, to_version: toVersion, new_version: r.version });
    return { ...r, ok: true as const, rolled_back_to: toVersion };
  }

  /**
   * Save through the operator API: "enabled implies ready" (PAR-11). A new workflow that is not ready is saved disabled; an
   * enabled workflow whose new version is not ready is disabled (audited). The caller gets the readiness checklist either way.
   */
  function saveWorkflowGated(w: unknown, by: string) {
    const r = saveWorkflow(w, by);
    if (!r.ok) return { ...r, enabled: false };
    const wid = (w as Workflow).id;
    const rd = workflowReadiness(w as Workflow);
    const row = db.prepare("SELECT enabled FROM workflows WHERE id=?").get(wid) as { enabled: number };
    if (row.enabled === 1 && !rd.ready) {
      db.prepare("UPDATE workflows SET enabled=0 WHERE id=?").run(wid);
      audit.append(`user:${by}`, "workflow.disabled_not_ready", { workflow: wid, version: r.version, problems: rd.problems });
      return { ...r, enabled: false, readiness: rd };
    }
    return { ...r, enabled: row.enabled === 1, readiness: rd };
  }

  /** PAR-11: what a workflow still needs (packs installed, secrets set) before it may be enabled. `warnings` name references
   *  that would read as nothing, so an approver would be shown a blank. They never block: a field this source has not sent
   *  yet may be one it sends only sometimes. `condition_warnings` name conditions that would misread a yes or no. */
  function workflowReadiness(wf: { steps?: unknown; trigger?: { hook?: string; when?: string } }, declaredPacks: string[] = []): Readiness {
    const have = new Set(secrets.names());
    const r = readiness(wf, packs, (n) => have.has(n), declaredPacks);
    if (!wf.trigger || !Array.isArray(wf.steps)) return r;
    const row = db.prepare("SELECT shape_json FROM hooks WHERE id=?").get(String(wf.trigger.hook ?? "")) as { shape_json: string | null } | undefined;
    const shape = row?.shape_json ? JSON.parse(row.shape_json) : {};
    const warnings = refGaps(wf as Parameters<typeof refGaps>[0], shape).slice(0, 20);
    const conditions = yesNoGaps(wf as Parameters<typeof yesNoGaps>[0], shape).slice(0, 20);
    return { ...r, ...(warnings.length ? { warnings } : {}), ...(conditions.length ? { condition_warnings: conditions } : {}) };
  }

  /** Enable/disable. Enabling is refused while the workflow is not ready (a run would fail on a missing pack or secret). */
  function setWorkflowEnabled(wid: string, enabled: boolean, by: string): { ok: boolean; error?: string; readiness?: Readiness } {
    const r = db.prepare("SELECT json FROM workflows WHERE id=?").get(wid) as { json: string } | undefined;
    if (!r) return { ok: false, error: "not_found" };
    if (enabled) {
      const rd = workflowReadiness(JSON.parse(r.json));
      if (!rd.ready) { audit.append(`user:${by}`, "workflow.enable_refused", { workflow: wid, problems: rd.problems }); return { ok: false, error: "not_ready", readiness: rd }; }
    }
    db.prepare("UPDATE workflows SET enabled=? WHERE id=?").run(enabled ? 1 : 0, wid);
    audit.append(`user:${by}`, "workflow.enabled", { workflow: wid, enabled });
    return { ok: true };
  }

  /**
   * Install a template: bind its workflow to a hook (an existing one, or a new signed hook) and save it DISABLED, so the
   * operator dry-runs it against the template's fixtures and fills the readiness checklist before anything runs.
   */
  function installTemplate(tid: string, a: { hook_id?: string; workflow_id?: string }, by: string) {
    const t = templates.get(tid);
    if (!t) return { ok: false as const, status: 404, error: "not_found" };
    const wid = a.workflow_id ?? t.id;
    if (!/^[a-z0-9_-]{1,64}$/.test(wid)) return { ok: false as const, status: 422, error: "workflow_id must match [a-z0-9_-]{1,64}" };
    if (db.prepare("SELECT 1 FROM workflows WHERE id=?").get(wid)) return { ok: false as const, status: 409, error: "workflow_exists", message: `workflow "${wid}" exists; pass workflow_id to install a second copy` };
    if (a.hook_id !== undefined && !ingress.hook(a.hook_id)) return { ok: false as const, status: 422, error: "no_such_hook" };
    const wf = { ...structuredClone(t.workflow), id: wid, from_template: { id: t.id, sha256: t.sha256 }, trigger: { ...t.workflow.trigger, hook: a.hook_id ?? "$HOOK" } };
    const errors = validateWorkflow(wf, packs);
    if (errors.length) return { ok: false as const, status: 422, error: "invalid", errors };
    const hook = a.hook_id ? { id: a.hook_id, url: `/hook/${a.hook_id}` } : createHook({ name: t.title });
    wf.trigger.hook = hook.id;
    const saved = saveWorkflow(wf, by, { enabled: false });
    if (!saved.ok) return { ok: false as const, status: 422, error: "invalid", errors: saved.errors };
    audit.append(`user:${by}`, "template.installed", { template: t.id, sha256: t.sha256, workflow: wid, hook: hook.id });
    return { ok: true as const, workflow_id: wid, enabled: false, hook, readiness: workflowReadiness(wf, t.packs), fixtures: t.fixtures.map((f) => f.name), lab: t.lab };
  }

  /**
   * PAR-5 simulate-before-enable: replay a DRAFT and the saved (live) version of the same workflow against the last N stored
   * events of its hook, as dry runs, and diff what each would have done: triggered or not, outcome, step path, outbound requests.
   * Nothing is stored (beyond one audit row per dry run) and nothing is sent. AI steps do call the model, so N is capped.
   */
  async function simulate(draft: unknown, o: { limit?: number } = {}) {
    const errors = validateWorkflow(draft, packs);
    if (errors.length) return { ok: false as const, errors };
    const d = draft as Workflow;
    const liveRow = db.prepare("SELECT json, enabled, version FROM workflows WHERE id=?").get(d.id) as { json: string; enabled: number; version: number } | undefined;
    const live = liveRow ? (JSON.parse(liveRow.json) as Workflow) : undefined;
    const n = Math.min(Math.max(Math.floor(o.limit ?? 20), 1), 50);
    const evs = (d.trigger.hook === "*" ? db.prepare("SELECT id FROM events ORDER BY seq DESC LIMIT ?").all(n) : db.prepare("SELECT id FROM events WHERE hook_id=? ORDER BY seq DESC LIMIT ?").all(d.trigger.hook, n)) as { id: string }[];
    type Sim = { triggered: boolean; outcome?: string; error?: string; path: string[]; requests: string[] };
    const one = async (w: Workflow, ev: NonNullable<ReturnType<typeof ingress.scopeOf>>): Promise<Sim> => {
      if (w.trigger.hook !== "*" && w.trigger.hook !== ev.hook) return { triggered: false, path: [], requests: [] };
      if (w.trigger.when) {
        try { if (!evalExpr(w.trigger.when, { scope: { event: ev }, refs: new Set(), secretsOk: false })) return { triggered: false, path: [], requests: [] }; } catch (e) { return { triggered: false, error: `trigger.when: ${(e as Error).message}`, path: [], requests: [] }; }
      }
      const r = await engine.dryRun(w, ev);
      const requests = r.steps.flatMap((s) => { const q = ((s.input as { request?: unknown })?.request ?? (s.type === "http" ? s.input : undefined)) as { method?: string; url?: string } | undefined; return q?.url ? [`${q.method ?? "GET"} ${q.url}`] : []; });
      return { triggered: true, outcome: r.outcome, error: r.error, path: r.steps.map((s) => `${s.id}:${s.status}`), requests };
    };
    const rows: { event_id: string; received_at: number; draft: Sim; live?: Sim; changed: boolean }[] = [];
    for (const { id: eid } of evs) {
      const ev = ingress.scopeOf(eid);
      if (!ev) continue;
      const a = await one(d, ev);
      const b = live ? await one(live, ev) : undefined;
      rows.push({ event_id: eid, received_at: ev.received_at, draft: a, live: b, changed: !b || JSON.stringify({ ...a, error: undefined }) !== JSON.stringify({ ...b, error: undefined }) });
    }
    const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
    return {
      ok: true as const, workflow: d.id, live_version: liveRow?.version ?? null, live_enabled: liveRow ? liveRow.enabled === 1 : null, events: rows.length,
      summary: { draft_triggered: count((r) => r.draft.triggered), live_triggered: count((r) => !!r.live?.triggered), draft_failed: count((r) => r.draft.outcome === "failed"), live_failed: count((r) => r.live?.outcome === "failed"), changed: count((r) => r.changed) },
      blast_radius: blastRadius(rows.filter((r) => r.draft.triggered).map((r) => ({ at: r.received_at, requests: r.draft.requests })), d.limits?.max_actions_per_hour),
      rows,
    };
  }

  /**
   * What enabling would DO, from the same replay: how many outbound requests, to which targets (method + host + path, query
   * dropped), and the busiest hour of the sample against the workflow's own breaker. Request strings are masked dry-run records.
   */
  function blastRadius(fired: { at: number; requests: string[] }[], cap?: number) {
    const targets = new Map<string, number>();
    for (const f of fired) for (const q of f.requests) {
      const [m, u] = q.split(" ", 2);
      let key = q;
      try { const x = new URL(u ?? ""); key = `${m} ${x.host}${x.pathname}`; } catch { /* keep as recorded */ }
      targets.set(key, (targets.get(key) ?? 0) + 1);
    }
    const hours = new Map<number, number>();
    for (const f of fired) hours.set(Math.floor(f.at / 3_600_000), (hours.get(Math.floor(f.at / 3_600_000)) ?? 0) + f.requests.length);
    const peak = Math.max(0, ...hours.values());
    return {
      requests: fired.reduce((n, f) => n + f.requests.length, 0),
      targets: [...targets].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 20).map(([target, count]) => ({ target, count })),
      peak_actions_per_hour: peak,
      breaker: cap ? { max_actions_per_hour: cap, would_trip: peak > cap } : null,
    };
  }

  /**
   * AI-5: draft a workflow from plain language and the hook's learned payload shape (server/ai/author.ts). The draft is saved
   * DISABLED under a fresh id (never overwriting an existing workflow); enabling it is a separate, human, readiness-checked act.
   */
  async function draftWorkflowFromText(text: string, hookId: string, by: string) {
    const h = ingress.hook(hookId);
    if (!h) return { ok: false as const, status: 422, error: "no_such_hook" };
    if (!text.trim() || text.length > 2000) return { ok: false as const, status: 422, error: "text must be 1..2000 chars" };
    const d = await draftWorkflow({ text, hookId, shape: JSON.parse(h.shape_json), provider: ai, validate: (w) => validateWorkflow(w, packs) });
    const base = d.workflow.id;
    let wid = base;
    for (let n = 2; db.prepare("SELECT 1 FROM workflows WHERE id=?").get(wid); n++) wid = `${base.slice(0, 36)}-${n}`;
    const wf = { ...d.workflow, id: wid };
    const saved = saveWorkflow(wf, by, { enabled: false });
    if (!saved.ok) return { ok: false as const, status: 422, error: "invalid", errors: saved.errors };
    audit.append(`user:${by}`, "workflow.drafted", { workflow: wid, source: d.source, attempts: d.attempts, hook: hookId });
    return { ok: true as const, workflow: wf, enabled: false, notes: d.notes, source: d.source, attempts: d.attempts, readiness: workflowReadiness(wf) };
  }

  /** Dry-run a template's workflow against one of its fixtures: nothing is stored, nothing is sent. */
  async function tryTemplate(tid: string, fixture?: string) {
    const t = templates.get(tid);
    if (!t) return { ok: false as const, errors: ["not_found"] };
    const fx = fixture === undefined ? t.fixtures[0] : t.fixtures.find((f) => f.name === fixture);
    if (!fx) return { ok: false as const, errors: [`no fixture "${fixture}"`] };
    const wf = { ...structuredClone(t.workflow), trigger: { ...t.workflow.trigger, hook: "tpl" } };
    const errors = validateWorkflow(wf, packs);
    if (errors.length) return { ok: false as const, errors };
    const body = JSON.stringify(fx.event ?? {});
    const ev = { id: "evt_fixture", hook: "tpl", method: "POST", content_type: "application/json", received_at: o.now?.() ?? Date.now(), headers: {}, query: {}, body: fx.event, raw_sha256: createHash("sha256").update(body).digest("hex") };
    return { ok: true as const, fixture: fx.name, ...(await engine.dryRun(wf as Workflow, ev as never)) };
  }

  // "SANTO builds it for you": drafts for a hook, a dry run of one, and one approval that turns them on (server/drafted.ts).
  const drafted = makeDrafted({
    db, audit, templates, packs, packConfig, secretNames: () => secrets.names(),
    hookShape: (hid) => { const h = ingress.hook(hid); return h ? JSON.parse(h.shape_json) : undefined; },
    scopeOf: (eid) => ingress.scopeOf(eid),
    readiness: workflowReadiness, validate: (w) => validateWorkflow(w, packs),
    save: (w, by) => saveWorkflow(w, by, { enabled: false }),
  });

  /** Dry-run the exact workflow a draft would turn on, on one of its template's sample events: nothing is stored or sent. */
  async function tryDraft(hid: string, tid: string, fixture?: string) {
    const d = drafted.one(hid, tid);
    if (!d) return { ok: false as const, errors: ["not_found"] };
    const fx = fixture === undefined ? d.template.fixtures[0] : d.template.fixtures.find((f) => f.name === fixture);
    if (!fx) return { ok: false as const, errors: [`no fixture "${fixture}"`] };
    const errors = validateWorkflow(d.workflow, packs);
    if (errors.length) return { ok: false as const, errors };
    const body = JSON.stringify(fx.event ?? {});
    const ev = { id: "evt_fixture", hook: hid, method: "POST", content_type: "application/json", received_at: o.now?.() ?? Date.now(), headers: {}, query: {}, body: fx.event, raw_sha256: createHash("sha256").update(body).digest("hex") };
    // A sample its own trigger would not start is said to be so, and its steps are not shown as something that would happen.
    let triggered = true;
    if (d.workflow.trigger.when) {
      try { triggered = !!evalExpr(d.workflow.trigger.when, { scope: { event: ev }, refs: new Set(), secretsOk: false }); } catch { triggered = false; }
    }
    const ran = triggered ? await engine.dryRun(d.workflow, ev as never, { standIns: true }) : { outcome: "not_triggered", steps: [] };
    return { ok: true as const, hash: d.hash, fixture: fx.name, triggered, missing_secrets: [] as string[], ...ran };
  }

  /**
   * FR33 Bible F12: turn example curl calls into a pack and PROVE it on a throwaway mock. Writes nothing and sends nothing to
   * the outside: the mock is a loopback server in a temp dir. The pack is always verified:false.
   */
  async function generatePackFromExamples(examples: Example[], opts: { id?: string; name?: string }, by: string) {
    const g = generatePack(examples, opts);
    if (!g.ok || !g.pack) return { ok: false as const, errors: g.errors, skipped: g.skipped };
    if (packs.byId.has(g.pack.id)) g.notes.push(`A pack with the id "${g.pack.id}" is already installed: installing this one will be refused. Pass a different id.`);
    const m = await mockTest(g.pack, g.cases, createApp);
    audit.append(`user:${by}`, "pack.generated", { pack: g.pack.id, actions: Object.keys(g.pack.actions).length, mock_ok: m.ok, skipped: g.skipped.length });
    return { ok: true as const, pack: g.pack, notes: g.notes, skipped: g.skipped, secrets_needed: g.secrets_needed, mock: m, file: `${g.pack.id}.json` };
  }
  /** Install a validated pack into the data dir (never the repo's packs/). Refuses an id that already exists; never overwrites. */
  function installGeneratedPack(pack: unknown, by: string): { ok: boolean; errors?: string[]; loaded?: boolean } {
    const errs = validatePack(pack);
    if (errs.length) return { ok: false, errors: errs };
    const p = pack as Pack;
    if (packs.byId.has(p.id)) return { ok: false, errors: [`a pack with the id "${p.id}" already exists`] };
    const dir = join(o.dataDir, "installed_packs");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${p.id}.json`);
    if (existsSync(file)) return { ok: false, errors: [`${p.id}.json already exists in the local pack folder`] };
    writeFileSync(file, JSON.stringify({ ...p, verified: false }, null, 2) + "\n", { flag: "wx" });
    const r = packs.reload();
    audit.append(`user:${by}`, "pack.installed", { pack: p.id, local: true, loaded: r.packs.some((x) => x.id === p.id) });
    return { ok: r.packs.some((x) => x.id === p.id), loaded: r.packs.some((x) => x.id === p.id), errors: r.errors.filter((e) => e.file.startsWith(`local/${p.id}`)).flatMap((e) => e.errors) };
  }

  // ANA's chat talks to the local models only, with a chat-sized answer so one question cannot hold a model for long.
  const anaChat = makeAnaChat({ db, drafts: (hid) => drafted.list(hid)?.drafts.map((x) => ({ title: x.title, ready: x.readiness.ready })), models: (local?.enabled ?? []).map((n) => ({ label: LOCAL_SPECS[n].label, provider: createLocalProvider(n, { ...local!.loads[n].config!, max_tokens: 900, timeout_ms: 90_000 }, process.env) })) });
  return { anaChat, drafted, tryDraft, localModels, generatePackFromExamples, installGeneratedPack, setHookAuthservId, setHookForm, tasks, setPublicUrl, repinPack, auditExport, workflowVersions, rollbackWorkflow, receipt, saveWorkflowGated, setHookRedaction, draftWorkflowFromText, simulate, tables, templates, workflowReadiness, setWorkflowEnabled, installTemplate, tryTemplate, db, audit, secrets, engine, ingress, key, createHook, rotateHookSecret, saveWorkflow, ai, packs, configurePack, packConfig, scheduler, tick, dryRun, cases, auth, sources };
}
export type App = ReturnType<typeof createApp>;
