// PAR-6 data tables: small keyed lookup tables and watchlists (VIP users, allowed admins, known-bad IPs, per-indicator first-seen),
// read by the `lookup` step and written by the `table_upsert` step or the admin API. Rules:
//   * Taint survives storage: a row written from AI-derived (tainted) data is stored tainted, and a run that reads it is tainted
//     from that step on, so AI output cannot be laundered through a table into an unapproved action.
//   * Rows may expire (ttl), so a watchlist doubles as a suppression window. Every write is audited (values are not).
//   * Bounded: names and keys are short, a row is at most 16 KB of JSON, a table at most 100k rows.
import type { DatabaseSync } from "node:sqlite";

export const TABLE_LIMITS = { rowBytes: 16_384, rowsPerTable: 100_000, keyChars: 256, tables: 200, ttlMaxS: 365 * 86_400 };
const NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;

export class TableError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

type AuditLike = { append(actor: string, action: string, data: unknown): unknown };
export type Row = { key: string; value: unknown; tainted: boolean; updated_at: number; expires_at: number | null; updated_by: string; deleted?: boolean };

export const TABLES_SCHEMA = `
CREATE TABLE IF NOT EXISTS data_tables (name TEXT PRIMARY KEY, description TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS data_rows (tbl TEXT NOT NULL, key TEXT NOT NULL, value_json TEXT NOT NULL, tainted INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  expires_at INTEGER, updated_by TEXT NOT NULL, PRIMARY KEY (tbl, key));
`;

export class Tables {
  db: DatabaseSync; audit: AuditLike; now: () => number;
  constructor(db: DatabaseSync, audit: AuditLike, now: () => number = Date.now) {
    this.db = db; this.audit = audit; this.now = now; db.exec(TABLES_SCHEMA);
    if (!(db.prepare("PRAGMA table_info(data_rows)").all() as { name: string }[]).some((c) => c.name === "deleted")) db.exec("ALTER TABLE data_rows ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0");
  }

  static checkName(name: unknown): string {
    if (typeof name !== "string" || !NAME_RE.test(name)) throw new TableError("invalid", "table name must match [a-z][a-z0-9_]{0,39}");
    return name;
  }
  private checkKey(key: unknown): string {
    const k = typeof key === "number" || typeof key === "boolean" ? String(key) : key;
    if (typeof k !== "string" || !k || k.length > TABLE_LIMITS.keyChars) throw new TableError("invalid", `key must be a non-empty string of at most ${TABLE_LIMITS.keyChars} chars`);
    return k;
  }
  private exists(name: string) { return !!this.db.prepare("SELECT 1 FROM data_tables WHERE name=?").get(name); }

  create(name: unknown, description: string, by: string) {
    const n = Tables.checkName(name);
    if (this.exists(n)) throw new TableError("conflict", `table ${n} exists`);
    if ((this.db.prepare("SELECT COUNT(*) n FROM data_tables").get() as { n: number }).n >= TABLE_LIMITS.tables) throw new TableError("limit", "too many tables");
    this.db.prepare("INSERT INTO data_tables(name,description,created_at,created_by) VALUES(?,?,?,?)").run(n, String(description ?? "").slice(0, 300), this.now(), by);
    this.audit.append(`user:${by}`, "table.created", { table: n });
    return { name: n };
  }

  list() {
    const t = this.now();
    return (this.db.prepare("SELECT name,description,created_at,created_by FROM data_tables ORDER BY name").all() as Record<string, unknown>[]).map((r) => ({
      ...r, rows: (this.db.prepare("SELECT COUNT(*) n FROM data_rows WHERE tbl=? AND deleted=0 AND (expires_at IS NULL OR expires_at>?)").get(r.name as string, t) as { n: number }).n,
    }));
  }

  /** The live row for a key, or undefined (missing or expired). */
  get(name: string, key: unknown): Row | undefined {
    const n = Tables.checkName(name);
    if (!this.exists(n)) throw new TableError("not_found", `no table ${n}`);
    const r = this.db.prepare("SELECT key,value_json,tainted,updated_at,expires_at,updated_by,deleted FROM data_rows WHERE tbl=? AND key=?").get(n, this.checkKey(key)) as Record<string, unknown> | undefined;
    if (!r || (r.expires_at !== null && (r.expires_at as number) <= this.now())) return undefined;
    if (r.deleted === 1) return { key: r.key as string, value: null, tainted: r.tainted === 1, updated_at: r.updated_at as number, expires_at: r.expires_at as number | null, updated_by: r.updated_by as string, deleted: true };
    return { key: r.key as string, value: JSON.parse(r.value_json as string), tainted: r.tainted === 1, updated_at: r.updated_at as number, expires_at: r.expires_at as number | null, updated_by: r.updated_by as string };
  }

  rows(name: string, limit = 100, offset = 0): Row[] {
    const n = Tables.checkName(name);
    if (!this.exists(n)) throw new TableError("not_found", `no table ${n}`);
    return (this.db.prepare("SELECT key,value_json,tainted,updated_at,expires_at,updated_by FROM data_rows WHERE tbl=? AND deleted=0 AND (expires_at IS NULL OR expires_at>?) ORDER BY key LIMIT ? OFFSET ?").all(n, this.now(), limit, offset) as Record<string, unknown>[])
      .map((r) => ({ key: r.key as string, value: JSON.parse(r.value_json as string), tainted: r.tainted === 1, updated_at: r.updated_at as number, expires_at: r.expires_at as number | null, updated_by: r.updated_by as string }));
  }

  /** Insert or replace one row. `tainted` is sticky only as long as the row: a later untainted write by a human clears it. */
  upsert(name: string, key: unknown, value: unknown, o: { tainted: boolean; ttl_s?: number; by: string }) {
    const n = Tables.checkName(name);
    if (!this.exists(n)) throw new TableError("not_found", `no table ${n}`);
    const k = this.checkKey(key);
    const json = JSON.stringify(value ?? null);
    if (Buffer.byteLength(json) > TABLE_LIMITS.rowBytes) throw new TableError("limit", `row larger than ${TABLE_LIMITS.rowBytes} bytes`);
    if (o.ttl_s !== undefined && (!Number.isFinite(o.ttl_s) || o.ttl_s <= 0 || o.ttl_s > TABLE_LIMITS.ttlMaxS)) throw new TableError("invalid", `ttl_s must be 1..${TABLE_LIMITS.ttlMaxS}`);
    const t = this.now();
    const fresh = !this.db.prepare("SELECT 1 FROM data_rows WHERE tbl=? AND key=?").get(n, k);
    if (fresh) {
      this.db.prepare("DELETE FROM data_rows WHERE tbl=? AND expires_at IS NOT NULL AND expires_at<=?").run(n, t); // reclaim expired rows before counting
      if ((this.db.prepare("SELECT COUNT(*) n FROM data_rows WHERE tbl=?").get(n) as { n: number }).n >= TABLE_LIMITS.rowsPerTable) throw new TableError("limit", `table ${n} is full`);
    }
    this.db.prepare("INSERT INTO data_rows(tbl,key,value_json,tainted,updated_at,expires_at,updated_by) VALUES(?,?,?,?,?,?,?) ON CONFLICT(tbl,key) DO UPDATE SET value_json=excluded.value_json, tainted=excluded.tainted, updated_at=excluded.updated_at, expires_at=excluded.expires_at, updated_by=excluded.updated_by, deleted=0")
      .run(n, k, json, o.tainted ? 1 : 0, t, o.ttl_s === undefined ? null : t + Math.round(o.ttl_s * 1000), o.by);
    this.audit.append(o.by.startsWith("run:") ? "engine" : `user:${o.by}`, "table.upsert", { table: n, key: k.slice(0, 64), tainted: o.tainted, ttl_s: o.ttl_s });
    return { key: k, created: fresh };
  }

  /**
   * Delete a row. A delete decided from AI-derived data (tainted) leaves a TOMBSTONE instead of nothing: the row's absence is
   * then itself tainted, so a later run that branches on "not found" needs an approval before it acts (no laundering through
   * absence). Tombstones keep the row's expiry, are hidden from listings, and a later write (human or untainted) replaces them.
   */
  remove(name: string, key: unknown, by: string, o: { tainted?: boolean } = {}): boolean {
    const n = Tables.checkName(name);
    if (o.tainted) {
      const r = this.db.prepare("UPDATE data_rows SET deleted=1, tainted=1, value_json='null', updated_at=?, updated_by=? WHERE tbl=? AND key=? AND deleted=0").run(this.now(), by, n, this.checkKey(key));
      if (r.changes) this.audit.append(by.startsWith("run:") ? "engine" : `user:${by}`, "table.delete", { table: n, key: String(key).slice(0, 64), tainted: true });
      return r.changes > 0;
    }
    const r = this.db.prepare("DELETE FROM data_rows WHERE tbl=? AND key=? AND deleted=0").run(n, this.checkKey(key));
    if (r.changes) this.audit.append(by.startsWith("run:") ? "engine" : `user:${by}`, "table.delete", { table: n, key: String(key).slice(0, 64) });
    return r.changes > 0;
  }
}
