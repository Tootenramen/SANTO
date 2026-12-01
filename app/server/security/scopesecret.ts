// Limit which workflows, poll sources and packs may use a secret (security). The vault has enforced scopes since SEC-4, and the
// posture check asks for them, but nothing could set one. This is the offline tool until the admin API has a route:
// STOP THE SERVICE (an audit row written by a second process while it runs can fork the hash chain), then
//   node --disable-warning=ExperimentalWarning server/security/scopesecret.ts <dataDir>                       list names and limits
//   ... <dataDir> <NAME> [--workflows id,id] [--packs id,id]                                                  set the limit (replaces it)
//   ... <dataDir> <NAME> --clear                                                                              no limit again
// A poll source is named in --workflows as source:<id>. No secret value is read or printed, and master.key is not opened.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { openDb, Audit } from "../store/db.ts";
import { Vault } from "./vault.ts";
import { whileStopped } from "./offline.ts";
import type { Scopes } from "./vault.ts";

function withVault<T>(dataDir: string, work: (v: Vault, db: ReturnType<typeof openDb>) => T): T {
  const path = join(dataDir, "santo.db");
  if (!existsSync(path)) throw new Error(`no santo.db in ${dataDir}`);
  const db = openDb(path);
  // Listing and scoping decrypt nothing, so the vault gets no real key: the tool cannot read a value even by mistake.
  try { return work(new Vault(db, Buffer.alloc(32), new Audit(db)), db); } finally { db.close(); }
}

export function listScopes(dataDir: string): { name: string; scopes: Scopes | null }[] {
  return withVault(dataDir, (v) => v.list().map((r) => ({ name: r.name, scopes: r.scopes })));
}

/** Replace a secret's limit (null removes it). A workflow or source id that is not in the install is refused: a typo would
 *  cut a running workflow off from its secret. Pack ids are not checked (packs are files, not rows). */
export function scopeSecret(dataDir: string, name: string, scopes: Scopes | null, actor = "operator"): void {
  // Refused while the server runs: a second writer can fork the audit chain. Listing only reads and is not.
  whileStopped(dataDir, () => withVault(dataDir, (vault, db) => {
    // A deleted secret keeps its rows, so the vault would "limit" it and say nothing.
    if (!vault.list().some((r) => r.name === name)) throw new Error(`unknown secret ${name}`);
    if (scopes) {
      const ids = (t: "workflows" | "sources") => (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t) ? (db.prepare(`SELECT id FROM ${t}`).all() as { id: string }[]).map((r) => r.id) : []);
      const known = new Set([...ids("workflows"), ...ids("sources").map((id) => `source:${id}`)]);
      const unknown = (scopes.workflows ?? []).filter((id) => !known.has(id));
      if (unknown.length) throw new Error(`no such workflow or source: ${unknown.join(", ")}`);
      if (!scopes.workflows?.length && !scopes.packs?.length) throw new Error("a limit must name at least one workflow, source or pack (use --clear to remove it)");
    }
    db.exec("BEGIN IMMEDIATE"); // the change and its audit row commit together
    try { vault.setScopes(name, scopes, actor); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
  }));
}

const USAGE = "usage: node server/security/scopesecret.ts <dataDir> [<NAME> (--workflows id,id [--packs id,id] | --clear)]   (stop the service first)";

/** The limit the arguments after the name ask for: null for --clear. Anything unclear is refused. */
function parseScopes(args: string[]): Scopes | null {
  if (args.length === 1 && args[0] === "--clear") return null;
  if (!args.length || args.length % 2) throw new Error(USAGE);
  const scopes: Scopes = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i] === "--workflows" ? "workflows" : args[i] === "--packs" ? "packs" : undefined;
    if (!key || scopes[key]) throw new Error(USAGE);
    scopes[key] = args[i + 1]!.split(",").map((x) => x.trim()).filter(Boolean);
  }
  return scopes;
}

if (import.meta.main) {
  const [dir, name, ...rest] = process.argv.slice(2);
  if (!dir) { console.error(USAGE); process.exit(2); }
  try {
    if (!name) console.log(JSON.stringify({ ok: true, secrets: listScopes(dir) }));
    else {
      const scopes = parseScopes(rest);
      scopeSecret(dir, name, scopes);
      console.log(JSON.stringify({ ok: true, name, scopes }));
    }
  } catch (e) { console.error(`refused: ${(e as Error).message}`); process.exit(1); }
}
