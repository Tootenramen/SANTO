// Master-key rotation (security, IDEAS round 2). Vault.rekey existed but nothing could call it, so a leaked data/master.key (a
// stolen backup, a copied disk) could not be rotated. This is the offline tool: STOP THE SERVICE, then
//   node --disable-warning=ExperimentalWarning server/security/rotatekey.ts <dataDir> [--resume]
// It re-seals, in ONE transaction, everything the master key (or a key derived from it) protects at rest:
//   * vault rows (AAD name|version)                       * hook secrets, current and in-grace previous (v1)
//   * legacy v1 `secrets` rows not yet migrated          * sealed task-link capabilities in parked runs (HKDF "santo.cap/1")
// Every new ciphertext is proven to open under the new key before the transaction commits; any failure changes nothing.
// What intentionally changes: approval-binding digests (HKDF "santo.binding/1"), so a pending approval's covered request is
// re-requested once (safe: a fresh human approval); the pseudonymization salt, so pseudonyms differ from earlier runs; canary refs.
// Key file, crash-safe: the new key is written to master.key.next (0600) BEFORE the commit, renamed over master.key AFTER it. A
// crash in between leaves .next; `--resume` proves the database opens under it and finishes the rename. The old key is gone.
// With SANTO_KEY set, the new key stays in master.key.next for the operator to move into the environment.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hkdfSync, randomBytes } from "node:crypto";
import { openDb, Audit } from "../store/db.ts";
import { loadMasterKey, open, seal } from "./secrets.ts";
import { Vault } from "./vault.ts";
import { whileStopped } from "./offline.ts";

const capKey = (k: Buffer) => Buffer.from(hkdfSync("sha256", k, Buffer.alloc(0), "santo.cap/1", 32));
const capAad = (run: string, task: string) => `santo.cap/1|${run}|${task}`;
const reseal = (oldK: Buffer, newK: Buffer, sealed: string, aad?: string) => { const s = seal(newK, open(oldK, sealed, aad), aad); open(newK, s, aad); return s; };
const tableExists = (db: ReturnType<typeof openDb>, t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);

export type RotateResult = { vault: number; hooks: number; legacy: number; capabilities: number; pending_approvals: number; key_file: string };

type RotateOpts = { newKey?: Buffer; actor?: string; dbPath?: string };
/** Rotate the install's master key. `newKey` is for tests; normally 32 fresh random bytes. Refused while the server runs: it
 *  would go on sealing new secrets with the old key it holds. */
export const rotateMasterKey = (dataDir: string, o: RotateOpts = {}): RotateResult => whileStopped(dataDir, () => rotate(dataDir, o));
function rotate(dataDir: string, o: RotateOpts): RotateResult {
  const next = join(dataDir, "master.key.next");
  if (existsSync(next)) throw new Error("master.key.next exists: a rotation was interrupted; run with --resume");
  const oldK = loadMasterKey(dataDir), newK = o.newKey ?? randomBytes(32);
  if (newK.length !== 32 || newK.equals(oldK)) throw new Error("the new key must be 32 bytes and differ from the old one");
  const db = openDb(o.dbPath ?? join(dataDir, "santo.db"));
  try {
    const audit = new Audit(db);
    // ---- plan everything in memory (throws before any write) ----
    const vault = new Vault(db, oldK, audit).planRekey(newK);
    const hooks = (db.prepare("SELECT id, secret_sealed, prev_secret_sealed FROM hooks").all() as { id: string; secret_sealed: string | null; prev_secret_sealed: string | null }[])
      .filter((h) => h.secret_sealed || h.prev_secret_sealed)
      .map((h) => ({ id: h.id, cur: h.secret_sealed ? reseal(oldK, newK, h.secret_sealed) : null, prev: h.prev_secret_sealed ? reseal(oldK, newK, h.prev_secret_sealed) : null }));
    const legacy = tableExists(db, "secrets") ? (db.prepare("SELECT name, sealed FROM secrets").all() as { name: string; sealed: string }[]).map((r) => ({ name: r.name, sealed: reseal(oldK, newK, r.sealed) })) : [];
    const oc = capKey(oldK), nc = capKey(newK);
    let capabilities = 0;
    const runs = (db.prepare("SELECT id, ctx_json FROM runs WHERE ctx_json LIKE '%\"caps\"%'").all() as { id: string; ctx_json: string }[]).flatMap((r) => {
      const ctx = JSON.parse(r.ctx_json) as { caps?: ({ task: string; sealed: string } | string)[] };
      if (!Array.isArray(ctx.caps) || !ctx.caps.some((c) => typeof c === "object")) return [];
      ctx.caps = ctx.caps.map((c) => { if (typeof c === "string") return c; capabilities++; return { task: c.task, sealed: reseal(oc, nc, c.sealed, capAad(r.id, c.task)) }; });
      return [{ id: r.id, ctx_json: JSON.stringify(ctx) }];
    });
    const pending = tableExists(db, "approvals") ? (db.prepare("SELECT COUNT(*) n FROM approvals WHERE status='pending'").get() as { n: number }).n : 0;
    // ---- key file first, then one transaction ----
    writeFileSync(next, newK.toString("base64url"), { mode: 0o600 });
    db.exec("BEGIN IMMEDIATE");
    try {
      vault();
      for (const h of hooks) db.prepare("UPDATE hooks SET secret_sealed=?, prev_secret_sealed=? WHERE id=?").run(h.cur, h.prev, h.id);
      for (const l of legacy) db.prepare("UPDATE secrets SET sealed=? WHERE name=?").run(l.sealed, l.name);
      for (const r of runs) db.prepare("UPDATE runs SET ctx_json=? WHERE id=?").run(r.ctx_json, r.id);
      audit.append(o.actor ?? "operator", "master_key.rotated", { vault: vault.count, hooks: hooks.length, legacy: legacy.length, capabilities, pending_approvals_rebind: pending });
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); rmSync(next, { force: true }); throw e; }
    const keyFile = finish(dataDir);
    return { vault: vault.count, hooks: hooks.length, legacy: legacy.length, capabilities, pending_approvals: pending, key_file: keyFile };
  } finally { db.close(); }
}

/** After the commit: master.key.next becomes master.key (unless the key lives in SANTO_KEY). */
function finish(dataDir: string): string {
  const next = join(dataDir, "master.key.next");
  if (process.env.SANTO_KEY) return next; // the operator moves it into the environment
  renameSync(next, join(dataDir, "master.key"));
  return join(dataDir, "master.key");
}

/** An interrupted rotation (crash after the commit, before the rename): prove the DB opens under .next, then finish. */
export const resumeRotation = (dataDir: string, dbPath?: string): string => whileStopped(dataDir, () => resume(dataDir, dbPath));
function resume(dataDir: string, dbPath?: string): string {
  const next = join(dataDir, "master.key.next");
  if (!existsSync(next)) throw new Error("nothing to resume: no master.key.next");
  const k = Buffer.from(readFileSync(next, "utf8").trim(), "base64url");
  const db = openDb(dbPath ?? join(dataDir, "santo.db"));
  try {
    const last = db.prepare("SELECT action FROM audit ORDER BY seq DESC LIMIT 1").get() as { action: string } | undefined;
    const h = db.prepare("SELECT secret_sealed FROM hooks WHERE secret_sealed IS NOT NULL LIMIT 1").get() as { secret_sealed: string } | undefined;
    if (h) open(k, h.secret_sealed); // throws if the commit never happened: then .next is stale and must be removed by hand
    else if (last?.action !== "master_key.rotated") throw new Error("cannot prove the database was re-sealed under master.key.next");
  } finally { db.close(); }
  return finish(dataDir);
}

if (import.meta.main) {
  const [dir, flag] = process.argv.slice(2);
  if (!dir) { console.error("usage: node server/security/rotatekey.ts <dataDir> [--resume]   (stop the service first)"); process.exit(2); }
  try {
    if (flag === "--resume") console.log(JSON.stringify({ ok: true, key_file: resumeRotation(dir) }));
    else console.log(JSON.stringify({ ok: true, ...rotateMasterKey(dir) }));
  } catch (e) { console.error(`rotation refused: ${(e as Error).message}`); process.exit(1); }
}
