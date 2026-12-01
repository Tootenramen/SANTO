// SQLite store (node:sqlite) plus a hash-chained audit log: every security-relevant action appends an entry whose
// hash covers the previous one, so edits, deletions and reordering are detectable by `verify()`.
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

/** Request-scoped audit context: rows written while serving a break-glass (elevated) request are tagged elevated: true. */
export const auditScope = new AsyncLocalStorage<{ elevated?: boolean }>();

export function id(prefix: string): string { return `${prefix}_${randomBytes(8).toString("hex")}`; }

export function canon(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(",")}}`;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS hooks (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, auth TEXT NOT NULL, secret_sealed TEXT, enabled INTEGER NOT NULL DEFAULT 1,
  rate_per_min INTEGER NOT NULL DEFAULT 600, max_body INTEGER NOT NULL DEFAULT 1048576, idempotency_path TEXT,
  shape_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, hook_id TEXT NOT NULL, received_at INTEGER NOT NULL,
  method TEXT NOT NULL, content_type TEXT, query_json TEXT, headers_json TEXT, body BLOB, body_sha256 TEXT NOT NULL,
  idempotency_key TEXT, auth_reason TEXT, source TEXT NOT NULL DEFAULT 'ingress');
CREATE UNIQUE INDEX IF NOT EXISTS events_idem ON events(hook_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS events_hook ON events(hook_id, seq);
CREATE TABLE IF NOT EXISTS workflows (id TEXT PRIMARY KEY, name TEXT NOT NULL, json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, workflow_version INTEGER NOT NULL, event_id TEXT NOT NULL, status TEXT NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0, ctx_json TEXT NOT NULL, error TEXT, started_at INTEGER, finished_at INTEGER, created_at INTEGER NOT NULL, wf_json TEXT, wake_at INTEGER);
CREATE INDEX IF NOT EXISTS runs_status ON runs(status, created_at);
CREATE TABLE IF NOT EXISTS run_steps (
  run_id TEXT NOT NULL, idx INTEGER NOT NULL, step_id TEXT NOT NULL, type TEXT NOT NULL, status TEXT NOT NULL,
  input_json TEXT, output_json TEXT, error TEXT, started_at INTEGER, finished_at INTEGER, PRIMARY KEY (run_id, idx));
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, step_idx INTEGER NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL,
  requested_at INTEGER NOT NULL, decided_by TEXT, decided_at INTEGER, note TEXT);
CREATE TABLE IF NOT EXISTS cases (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, severity TEXT NOT NULL, status TEXT NOT NULL, tags_json TEXT NOT NULL,
  event_id TEXT, run_id TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS run_costs (seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, provider TEXT NOT NULL, model TEXT, ok INTEGER NOT NULL, ms INTEGER NOT NULL,
  input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL, cost_usd REAL NOT NULL, estimated INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS run_costs_run ON run_costs(run_id);
CREATE INDEX IF NOT EXISTS run_costs_at ON run_costs(at);
CREATE TABLE IF NOT EXISTS schedules (workflow_id TEXT PRIMARY KEY, expr TEXT NOT NULL, next_at INTEGER, last_fired_at INTEGER);
CREATE TABLE IF NOT EXISTS compensations (seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, step_id TEXT NOT NULL, action TEXT NOT NULL,
  undo_action TEXT NOT NULL, input_json TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, done_at INTEGER, done_by TEXT, error TEXT);
CREATE INDEX IF NOT EXISTS compensations_run ON compensations(run_id);
CREATE TABLE IF NOT EXISTS irreversible (seq INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, step_id TEXT NOT NULL, action TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS irreversible_run ON irreversible(run_id);
CREATE TABLE IF NOT EXISTS action_log (workflow_id TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS action_log_wf_at ON action_log(workflow_id, at);
CREATE TABLE IF NOT EXISTS dead_letters (run_id TEXT PRIMARY KEY, error TEXT NOT NULL, created_at INTEGER NOT NULL, requeued_run TEXT);
CREATE INDEX IF NOT EXISTS dead_letters_requeued ON dead_letters(requeued_run);
CREATE TABLE IF NOT EXISTS pack_configs (pack_id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, sealed TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS memory_facts (id TEXT PRIMARY KEY, subject TEXT NOT NULL, value TEXT NOT NULL, role TEXT NOT NULL,
  confirmed_by TEXT NOT NULL, confirmed_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
  data_json TEXT NOT NULL, prev_hash TEXT NOT NULL, entry_hash TEXT NOT NULL);
`;

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  db.exec(SCHEMA);
  // Additive migrations for databases created before a column existed.
  const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));
  const runCols = cols("runs");
  if (!runCols.has("wf_json")) db.exec("ALTER TABLE runs ADD COLUMN wf_json TEXT");
  if (!runCols.has("wake_at")) db.exec("ALTER TABLE runs ADD COLUMN wake_at INTEGER");
  for (const c of ["triggered_by", "workflow_author"]) if (!runCols.has(c)) db.exec(`ALTER TABLE runs ADD COLUMN ${c} TEXT`);
  if (!runCols.has("elevated")) db.exec("ALTER TABLE runs ADD COLUMN elevated INTEGER NOT NULL DEFAULT 0"); // scheduled by a break-glass request
  // Set when a pack's own rule did not accept a reply in this run. Runs made before this column existed stay unmarked.
  if (!runCols.has("unconfirmed")) db.exec("ALTER TABLE runs ADD COLUMN unconfirmed INTEGER NOT NULL DEFAULT 0");
  db.exec("CREATE INDEX IF NOT EXISTS runs_doubtful ON runs(created_at) WHERE unconfirmed=1"); // only the marked rows
  // A person's "I checked the other system". Beside unconfirmed, which stays: the reply was still not accepted.
  if (!runCols.has("checked_by")) db.exec("ALTER TABLE runs ADD COLUMN checked_by TEXT");
  if (!runCols.has("checked_at")) db.exec("ALTER TABLE runs ADD COLUMN checked_at INTEGER");
  if (!cols("workflows").has("updated_by")) db.exec("ALTER TABLE workflows ADD COLUMN updated_by TEXT");
  const hookCols = cols("hooks");
  if (!hookCols.has("dedup_path")) db.exec("ALTER TABLE hooks ADD COLUMN dedup_path TEXT");
  if (!hookCols.has("dedup_window_s")) db.exec("ALTER TABLE hooks ADD COLUMN dedup_window_s INTEGER");
  if (!hookCols.has("redact_paths")) db.exec("ALTER TABLE hooks ADD COLUMN redact_paths TEXT");
  // CORE-11: raw events are immutable, enforced by the store itself (a bug or a migration cannot rewrite or drop evidence).
  // Retention, if it is ever added, must drop these triggers inside one audited transaction.
  db.exec("CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'raw events are immutable'); END");
  db.exec("CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'raw events are immutable'); END");
  if (!hookCols.has("prev_secret_sealed")) db.exec("ALTER TABLE hooks ADD COLUMN prev_secret_sealed TEXT");
  if (!hookCols.has("prev_until")) db.exec("ALTER TABLE hooks ADD COLUMN prev_until INTEGER");
  if (!hookCols.has("authserv_id")) db.exec("ALTER TABLE hooks ADD COLUMN authserv_id TEXT"); // CORE-19 trusted Authentication-Results issuer
  if (!hookCols.has("form_json")) db.exec("ALTER TABLE hooks ADD COLUMN form_json TEXT"); // PAR-9 public form page
  if (!hookCols.has("canary")) db.exec("ALTER TABLE hooks ADD COLUMN canary INTEGER NOT NULL DEFAULT 0"); // decoy hook URL
  if (!cols("events").has("dedup_key")) db.exec("ALTER TABLE events ADD COLUMN dedup_key TEXT");
  // Covers both run queries of the report, so neither reads the (large) run rows. It starts with the same two columns
  // as the index it replaces.
  db.exec("CREATE INDEX IF NOT EXISTS runs_report ON runs(workflow_id, created_at, status, finished_at)");
  db.exec("DROP INDEX IF EXISTS runs_wf_created");
  if (!cols("approvals").has("expires_at")) db.exec("ALTER TABLE approvals ADD COLUMN expires_at INTEGER");
  // Approval binding: what the approver saw (preview of the covered requests) and whether the approval re-confirms a changed request.
  if (!cols("approvals").has("preview_json")) db.exec("ALTER TABLE approvals ADD COLUMN preview_json TEXT");
  if (!cols("approvals").has("kind")) db.exec("ALTER TABLE approvals ADD COLUMN kind TEXT");
  // Read on every engine tick (expiry) and every approval step; approvals are never deleted.
  db.exec("CREATE INDEX IF NOT EXISTS approvals_run ON approvals(run_id)");
  db.exec("CREATE INDEX IF NOT EXISTS approvals_status ON approvals(status, expires_at)");
  // Every saved version of every workflow (history + rollback). Backfilled once from the current definitions.
  db.exec("CREATE TABLE IF NOT EXISTS workflow_versions (workflow_id TEXT NOT NULL, version INTEGER NOT NULL, json TEXT NOT NULL, saved_at INTEGER NOT NULL, saved_by TEXT, PRIMARY KEY (workflow_id, version))");
  db.exec("INSERT OR IGNORE INTO workflow_versions(workflow_id,version,json,saved_at,saved_by) SELECT id,version,json,updated_at,updated_by FROM workflows");
  db.exec("CREATE INDEX IF NOT EXISTS events_dedup ON events(hook_id, dedup_key, received_at) WHERE dedup_key IS NOT NULL");
  // The event view and the briefing look these up once per event, on the listener's event loop. Without an index each
  // lookup reads the whole table, and one briefing on a large store would stop the app for minutes.
  db.exec("CREATE INDEX IF NOT EXISTS runs_event ON runs(event_id)");
  db.exec("CREATE INDEX IF NOT EXISTS cases_event ON cases(event_id)");
  db.exec("CREATE INDEX IF NOT EXISTS events_received ON events(received_at)");
  // The run list is the console's most loaded page; without this it reads and sorts every run to show the newest.
  db.exec("CREATE INDEX IF NOT EXISTS runs_created ON runs(created_at)");
  if (!cols("audit").has("v")) db.exec("ALTER TABLE audit ADD COLUMN v INTEGER"); // NULL = v1 preimage
  db.prepare("INSERT OR IGNORE INTO meta(k,v) VALUES('schema','1')").run();
  return db;
}

export const GENESIS = "0".repeat(64);

/** v1: "prev|ts|actor|action|data" (ambiguous if a field holds "|"). v2: JSON.stringify([prev, ts, actor, action, data]). */
export function entryHash(v: number, prev: string, ts: number, actor: string, action: string, dataJson: string): string {
  const pre = v === 1 ? `${prev}|${ts}|${actor}|${action}|${dataJson}` : JSON.stringify([prev, ts, actor, action, dataJson]);
  return createHash("sha256").update(pre).digest("hex");
}

export type Verification = { ok: boolean; count: number; brokenAt?: number; head: string; reason?: string };
type ChainRow = { seq: number; ts: number; actor: string; action: string; data_json: string; prev_hash: string; entry_hash: string; v: number | null };
const ROW = "seq,ts,actor,action,data_json,prev_hash,entry_hash,v";
/** The one set of chain rules, fed rows in seq order. */
function chainWalk(count: number) {
  let prev = GENESIS, sawV2 = false;
  return {
    next(r: ChainRow): Verification | undefined {
      const v = r.v ?? 1;
      if (v !== 1 && v !== 2) return { ok: false, count, brokenAt: r.seq, head: prev, reason: `unknown format v${v}` };
      if (v === 1 && sawV2) return { ok: false, count, brokenAt: r.seq, head: prev, reason: "v1 entry after v2 (downgrade)" };
      if (v === 2) sawV2 = true;
      if (r.prev_hash !== prev || r.entry_hash !== entryHash(v, prev, r.ts, r.actor, r.action, r.data_json)) return { ok: false, count, brokenAt: r.seq, head: prev, reason: "hash mismatch" };
      prev = r.entry_hash;
      return undefined;
    },
    done: (): Verification => ({ ok: true, count, head: prev }),
  };
}

export class Audit {
  db: DatabaseSync;
  listeners = new Set<(e: { seq: number; ts: number; actor: string; action: string; data_json: string }) => void>();
  constructor(db: DatabaseSync) { this.db = db; }

  append(actor: string, action: string, data: unknown, ts = Date.now()): { seq: number; hash: string } {
    // v2 hashes an unambiguous JSON array; control chars are still refused in actor/action (and "|", so v1 readers stay safe).
    if (/[|\x00-\x1f\x7f]/.test(actor + action)) throw new Error("audit actor/action may not contain | or control characters");
    const last = this.db.prepare("SELECT entry_hash FROM audit ORDER BY seq DESC LIMIT 1").get() as { entry_hash: string } | undefined;
    const prev = last?.entry_hash ?? GENESIS;
    const tagged = auditScope.getStore()?.elevated && data && typeof data === "object" && !Array.isArray(data) ? { ...(data as object), elevated: true } : data;
    const json = canon(tagged);
    const hash = entryHash(2, prev, ts, actor, action, json);
    const r = this.db.prepare("INSERT INTO audit(ts,actor,action,data_json,prev_hash,entry_hash,v) VALUES(?,?,?,?,?,?,2)").run(ts, actor, action, json, prev, hash);
    const seq = Number(r.lastInsertRowid);
    // Live listeners (the admin SSE stream) only ever see COMMITTED rows: a row written inside a transaction is held until
    // the transaction ends, then emitted only if it is still there with the same hash (a rollback drops it). A listener can
    // never break the write.
    if (this.listeners.size) { this.held.push({ seq, ts, actor, action, data_json: json, hash }); this.flushSoon(); }
    return { seq, hash };
  }

  private held: { seq: number; ts: number; actor: string; action: string; data_json: string; hash: string }[] = [];
  private flushing = false;
  private flushSoon() {
    if (!this.db.isTransaction) return this.flush();
    if (this.flushing) return;
    this.flushing = true;
    setImmediate(() => { this.flushing = false; this.flushSoon(); });
  }
  private flush() {
    const rows = this.held; this.held = [];
    for (const r of rows) {
      const still = this.db.prepare("SELECT entry_hash FROM audit WHERE seq=?").get(r.seq) as { entry_hash: string } | undefined;
      if (still?.entry_hash !== r.hash) continue; // rolled back
      for (const l of this.listeners) { try { l({ seq: r.seq, ts: r.ts, actor: r.actor, action: r.action, data_json: r.data_json }); } catch { /* ignore */ } }
    }
  }

  /** Walk the chain. v1 rows (v NULL) verify with the v1 preimage; once a v2 row appears, a later v1 row is a downgrade. */
  verify(): Verification {
    const walk = chainWalk((this.db.prepare("SELECT COUNT(*) AS n FROM audit").get() as { n: number }).n);
    for (const r of this.db.prepare("SELECT " + ROW + " FROM audit ORDER BY seq").iterate() as Iterable<ChainRow>) {
      const broken = walk.next(r);
      if (broken) return broken;
    }
    return walk.done();
  }

  private verifying: Promise<Verification> | undefined;
  /**
   * The same full walk for the running app: every row, every time, but in slices that give the listener a turn between
   * them (one pass over 300,000 rows takes about 3 s). Nothing is cached, so an edit to an old row is still found.
   * Callers that arrive while a walk is running share its result. It covers the rows that existed when it began.
   */
  verifyYielding(slice = 2000): Promise<Verification> {
    return (this.verifying ??= (async () => {
      const end = this.db.prepare("SELECT MAX(seq) AS top, COUNT(*) AS n FROM audit").get() as { top: number | null; n: number };
      const walk = chainWalk(end.n);
      const page = this.db.prepare("SELECT " + ROW + " FROM audit WHERE seq > ? AND seq <= ? ORDER BY seq LIMIT ?");
      for (let after = Number.MIN_SAFE_INTEGER; end.top !== null;) {
        const rows = page.all(after, end.top, slice) as ChainRow[];
        for (const r of rows) {
          const broken = walk.next(r);
          if (broken) return broken;
        }
        if (rows.length < slice) break;
        after = rows.at(-1)!.seq;
        await new Promise<void>((go) => setImmediate(go));
      }
      return walk.done();
    })().finally(() => { this.verifying = undefined; }));
  }
}
