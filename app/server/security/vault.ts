// Secret lifecycle (SEC-4): versions, rotation with a grace window, per-secret scopes, usage audit and master-key re-seal.
// Self-contained (owns its table) so the app can swap its SecretStore for it. Rules:
//   * Values are sealed with AES-256-GCM bound to "santo.secret/1|<name>|<version>": a ciphertext moved to another
//     name or version does not open.
//   * `get(name, consumer)` returns the CURRENT version, only to a consumer the secret's scopes allow (no scopes = any
//     consumer; set scopes to restrict), and appends `secret.used` to the audit chain (name, version, consumer; never the value).
//   * `rotate` makes a new current version; the previous one stays openable for `graceMs` through `getVersion` (for
//     in-flight runs and providers that accept both during a switch-over), then it is refused and wiped.
//   * `rekey` re-seals every live version under a new master key in one transaction, after proving each opens under it.
//   * Canaries (IDEAS-security #2): a decoy secret nothing legitimate uses. Any use still SERVES the decoy value (the attacker is
//     not tipped off, and an externally monitored canary token keeps working) and is audited as `secret.canary_tripped` and
//     reported through `onCanary` (core opens a high-severity case). Which secret is a canary is invisible to viewers: `list()`
//     does not say, and the marking is audited as an HMAC of the name under the master key, not the name.
import type { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import { open, seal } from "./secrets.ts";

export type Consumer = { workflow?: string; pack?: string };
export type Scopes = { workflows?: string[]; packs?: string[] };
type AuditLike = { append(actor: string, action: string, data: unknown): unknown };
type Row = { name: string; version: number; sealed: string | null; scopes_json: string | null; created_at: number; retired_at: number | null; grace_until: number | null };

const NAME_RE = /^[A-Za-z0-9_]{1,64}$/;
const ID_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
/** A poll source reads its secrets under this name (server/hooks/sources.ts), so a workflow scope must be able to list it. */
const SOURCE_RE = /^source:src_[a-f0-9]{16}$/;
export const MAX_GRACE_MS = 7 * 24 * 3600_000;

export class SecretError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

const aad = (name: string, version: number) => `santo.secret/1|${name}|${version}`;

function checkScopes(s: Scopes | undefined): void {
  if (s === undefined) return;
  for (const k of ["workflows", "packs"] as const) {
    const v = s[k];
    if (v !== undefined && (!Array.isArray(v) || v.length > 100 || v.some((x) => typeof x !== "string" || !(ID_RE.test(x) || (k === "workflows" && SOURCE_RE.test(x)))))) throw new SecretError("invalid", `scopes.${k} must be an array of ids`);
  }
}

export class Vault {
  db: DatabaseSync; key: Buffer; audit: AuditLike; now: () => number;
  /** Called after a canary was used (and audited). Must not throw into the caller; errors are swallowed. */
  onCanary?: (e: { name: string; version: number; consumer: Consumer }) => void;
  constructor(db: DatabaseSync, key: Buffer, audit: AuditLike, now: () => number = Date.now) {
    this.db = db; this.key = key; this.audit = audit; this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS vault (name TEXT NOT NULL, version INTEGER NOT NULL, sealed TEXT, scopes_json TEXT,
      created_at INTEGER NOT NULL, retired_at INTEGER, grace_until INTEGER, PRIMARY KEY (name, version));
    CREATE TABLE IF NOT EXISTS vault_canaries (name TEXT PRIMARY KEY, created_at INTEGER NOT NULL, created_by TEXT NOT NULL,
      trips INTEGER NOT NULL DEFAULT 0, last_trip_at INTEGER);`);
  }

  /** The audit handle for a canary: an HMAC under the master key, so a viewer cannot match it against the names they can list. */
  private canaryRef(name: string): string { return createHmac("sha256", this.key).update(`santo.canary/1|${name}`).digest("hex").slice(0, 32); }

  /** Mark an existing secret as a decoy (admin action). Its value should look real; it is served, never used for real. */
  markCanary(name: string, actor = "operator") {
    if (!this.current(name)) throw new SecretError("not_found", `unknown secret ${name}`);
    this.db.prepare("INSERT OR IGNORE INTO vault_canaries(name,created_at,created_by) VALUES(?,?,?)").run(name, this.now(), actor);
    this.audit.append(actor, "secret.canary_set", { ref: this.canaryRef(name) });
  }

  isCanary(name: string): boolean { return !!this.db.prepare("SELECT 1 FROM vault_canaries WHERE name=?").get(name); }

  /** Admin view only (never expose through a `read` route): which secrets are decoys and how often they were touched. */
  canaries(): { name: string; ref: string; created_at: number; trips: number; last_trip_at: number | null }[] {
    return (this.db.prepare("SELECT name,created_at,trips,last_trip_at FROM vault_canaries ORDER BY name").all() as { name: string; created_at: number; trips: number; last_trip_at: number | null }[])
      .map((r) => ({ ...r, ref: this.canaryRef(r.name) }));
  }

  private trip(row: Row, c: Consumer) {
    if (!this.db.prepare("UPDATE vault_canaries SET trips=trips+1, last_trip_at=? WHERE name=?").run(this.now(), row.name).changes) return;
    this.audit.append("engine", "secret.canary_tripped", { name: row.name, version: row.version, consumer: c, ref: this.canaryRef(row.name) });
    try { this.onCanary?.({ name: row.name, version: row.version, consumer: c }); } catch { /* the alert path must not break the run */ }
  }

  private current(name: string): Row | undefined {
    return this.db.prepare("SELECT * FROM vault WHERE name=? AND retired_at IS NULL ORDER BY version DESC LIMIT 1").get(name) as Row | undefined;
  }

  /** Create a secret, or replace it with no grace (use `rotate` to keep the old version briefly). */
  set(name: string, value: string, scopes?: Scopes, actor = "operator"): { version: number } {
    return this.write(name, value, scopes, 0, actor, "secret.set");
  }

  rotate(name: string, value: string, graceMs: number, actor = "operator"): { version: number } {
    if (!this.current(name)) throw new SecretError("not_found", `unknown secret ${name}`);
    return this.write(name, value, undefined, Math.min(Math.max(0, graceMs), MAX_GRACE_MS), actor, "secret.rotated");
  }

  private write(name: string, value: string, scopes: Scopes | undefined, graceMs: number, actor: string, action: string): { version: number } {
    if (!NAME_RE.test(name)) throw new SecretError("invalid", "secret name must be [A-Za-z0-9_]{1,64}");
    if (typeof value !== "string" || value.length === 0 || value.length > 16_384) throw new SecretError("invalid", "secret value must be 1..16384 characters");
    checkScopes(scopes);
    const now = this.now();
    let version = 0, scopesJson: string | null = null;
    this.db.exec("BEGIN IMMEDIATE"); // reads inside the write transaction: two writers cannot both claim the same version
    try {
      const cur = this.current(name);
      version = ((this.db.prepare("SELECT MAX(version) AS v FROM vault WHERE name=?").get(name) as { v: number | null }).v ?? 0) + 1;
      scopesJson = scopes !== undefined ? JSON.stringify(scopes) : cur?.scopes_json ?? null;
      if (cur) {
        if (graceMs > 0) this.db.prepare("UPDATE vault SET retired_at=?, grace_until=? WHERE name=? AND version=?").run(now, now + graceMs, name, cur.version);
        else this.db.prepare("UPDATE vault SET retired_at=?, grace_until=NULL, sealed=NULL WHERE name=? AND version=?").run(now, name, cur.version);
      }
      this.db.prepare("INSERT INTO vault(name,version,sealed,scopes_json,created_at) VALUES(?,?,?,?,?)").run(name, version, seal(this.key, value, aad(name, version)), scopesJson, now);
      this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
    this.audit.append(actor, action, { name, version, grace_ms: graceMs || undefined, scoped: scopesJson !== null });
    return { version };
  }

  setScopes(name: string, scopes: Scopes | null, actor = "operator") {
    if (scopes !== null) checkScopes(scopes);
    const r = this.db.prepare("UPDATE vault SET scopes_json=? WHERE name=?").run(scopes === null ? null : JSON.stringify(scopes), name);
    if (!r.changes) throw new SecretError("not_found", `unknown secret ${name}`);
    this.audit.append(actor, "secret.scoped", { name, scopes });
  }

  private allowed(row: Row, c: Consumer): boolean {
    if (!row.scopes_json) return true;
    const s = JSON.parse(row.scopes_json) as Scopes;
    // A pack is allowed by its own id; a workflow step by the workflow id. Either listed scope admits the consumer.
    return (!!c.pack && !!s.packs?.includes(c.pack)) || (!!c.workflow && !!s.workflows?.includes(c.workflow));
  }

  private openRow(row: Row, c: Consumer): string {
    this.trip(row, c); // before the scope check: an out-of-scope reach for a decoy is exactly what it is there to catch
    if (!this.allowed(row, c)) {
      this.audit.append("engine", "secret.denied", { name: row.name, version: row.version, consumer: c });
      throw new SecretError("out_of_scope", `secret ${row.name} is not available to ${c.pack ? `pack ${c.pack}` : `workflow ${c.workflow ?? "?"}`}`);
    }
    const v = open(this.key, row.sealed!, aad(row.name, row.version));
    this.audit.append("engine", "secret.used", { name: row.name, version: row.version, consumer: c });
    return v;
  }

  /** Current value for a consumer. Throws not_found / out_of_scope. */
  get(name: string, consumer: Consumer): { value: string; version: number } {
    const row = this.current(name);
    if (!row) throw new SecretError("not_found", `unknown secret ${name}`);
    return { value: this.openRow(row, consumer), version: row.version };
  }

  /** A specific version: the current one, or a retired one still inside its grace window. */
  getVersion(name: string, version: number, consumer: Consumer): string {
    this.sweep();
    const row = this.db.prepare("SELECT * FROM vault WHERE name=? AND version=?").get(name, version) as Row | undefined;
    if (!row || !row.sealed) throw new SecretError("expired", `secret ${name} v${version} is no longer available`);
    if (row.retired_at !== null && (row.grace_until ?? 0) <= this.now()) throw new SecretError("expired", `secret ${name} v${version} grace ended`);
    return this.openRow(row, consumer);
  }

  /** Wipes retired versions whose grace has ended. Returns how many were wiped. */
  sweep(): number {
    return Number(this.db.prepare("UPDATE vault SET sealed=NULL WHERE retired_at IS NOT NULL AND sealed IS NOT NULL AND COALESCE(grace_until,0) <= ?").run(this.now()).changes);
  }

  delete(name: string, actor = "operator") {
    const r = this.db.prepare("UPDATE vault SET sealed=NULL, retired_at=COALESCE(retired_at, ?), grace_until=NULL WHERE name=?").run(this.now(), name);
    if (!r.changes) throw new SecretError("not_found", `unknown secret ${name}`);
    this.db.prepare("DELETE FROM vault_canaries WHERE name=?").run(name);
    this.audit.append(actor, "secret.deleted", { name });
  }

  /** Names and metadata only: never values. */
  list(): { name: string; version: number; scopes: Scopes | null; updated_at: number; in_grace: number }[] {
    this.sweep();
    const rows = this.db.prepare("SELECT * FROM vault WHERE retired_at IS NULL ORDER BY name").all() as Row[];
    return rows.map((r) => ({
      name: r.name, version: r.version, scopes: r.scopes_json ? (JSON.parse(r.scopes_json) as Scopes) : null, updated_at: r.created_at,
      in_grace: (this.db.prepare("SELECT COUNT(*) AS n FROM vault WHERE name=? AND retired_at IS NOT NULL AND sealed IS NOT NULL").get(r.name) as { n: number }).n,
    }));
  }

  /** Re-seal everything under a new master key. All-or-nothing; the caller persists the new key only after this returns. */
  rekey(newKey: Buffer, actor = "operator"): { resealed: number } {
    const apply = this.planRekey(newKey);
    this.db.exec("BEGIN IMMEDIATE");
    try { apply(); this.db.exec("COMMIT"); } catch (e) { this.db.exec("ROLLBACK"); throw e; }
    this.key = newKey;
    this.audit.append(actor, "vault.rekeyed", { resealed: apply.count });
    return { resealed: apply.count };
  }

  /**
   * Re-seal every live version under `newKey` IN MEMORY (each proven to open under it) and return the writes, for a caller that
   * owns the transaction (server/security/rotatekey.ts rotates the whole install in one). Throws before anything is written.
   */
  planRekey(newKey: Buffer): (() => void) & { count: number } {
    if (newKey.length !== 32) throw new SecretError("invalid", "master key must be 32 bytes");
    this.sweep();
    const rows = this.db.prepare("SELECT * FROM vault WHERE sealed IS NOT NULL").all() as Row[];
    const next = rows.map((r) => {
      const ctx = aad(r.name, r.version);
      const sealed = seal(newKey, open(this.key, r.sealed!, ctx), ctx);
      open(newKey, sealed, ctx); // throws unless it opens under the new key, before anything is written
      return { r, sealed };
    });
    const apply = () => { for (const { r, sealed } of next) this.db.prepare("UPDATE vault SET sealed=? WHERE name=? AND version=?").run(sealed, r.name, r.version); };
    return Object.assign(apply, { count: next.length });
  }
}
