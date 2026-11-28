// Signed audit export (SEC-3). The export carries every audit entry plus a checkpoint {seq, head_hash, entry_count, time, kid}
// signed with an Ed25519 audit key that lives only in the data dir. `verifier/verify-audit.ts` checks it offline with nothing
// but the Node standard library and a public key the CALLER supplies (the key embedded in an export is a hint, never trusted).
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

export const EXPORT_FORMAT = "santo.audit-export/1";
export const CHECKPOINT_DOMAIN = "santo.audit-checkpoint/1\n";

export type AuditKey = { privateKey: KeyObject; publicKey: KeyObject; kid: string; pub: string };
export type ExportEntry = { seq: number; ts: number; actor: string; action: string; data_json: string; prev_hash: string; entry_hash: string; v?: number };
export type Checkpoint = { seq: number; head_hash: string; entry_count: number; time: number; kid: string; alg: "Ed25519"; sig: string };
export type AuditExport = { format: string; exported_at: number; public_key: { kid: string; pub: string }; entries: ExportEntry[]; checkpoint: Checkpoint };

/** Raw 32-byte Ed25519 public key, base64url. kid = first 16 hex of its SHA-256. */
export function keyInfo(publicKey: KeyObject): { kid: string; pub: string } {
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
  return { kid: createHash("sha256").update(raw).digest("hex").slice(0, 16), pub: raw.toString("base64url") };
}

/** Loads data/audit_ed25519.pem, creating it (mode 0600) on first use. */
export function loadAuditKey(dataDir: string): AuditKey {
  const f = join(dataDir, "audit_ed25519.pem");
  if (!existsSync(f)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    writeFileSync(f, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
  }
  const privateKey = createPrivateKey(readFileSync(f));
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("audit key must be Ed25519");
  const publicKey = createPublicKey(privateKey);
  return { privateKey, publicKey, ...keyInfo(publicKey) };
}

/** The exact bytes a checkpoint signature covers: a domain tag, then the checkpoint fields in a fixed order. */
export function checkpointMessage(c: Omit<Checkpoint, "sig">): Buffer {
  return Buffer.from(CHECKPOINT_DOMAIN + JSON.stringify([c.alg, c.kid, c.seq, c.head_hash, c.entry_count, c.time]), "utf8");
}

export function exportAudit(db: DatabaseSync, key: AuditKey, now = Date.now()): AuditExport {
  // A `v` column (preimage format, SEC-10) is exported when the store has one; rows without it are v1.
  const hasV = (db.prepare("PRAGMA table_info(audit)").all() as { name: string }[]).some((c) => c.name === "v");
  const entries = (db.prepare(`SELECT seq,ts,actor,action,data_json,prev_hash,entry_hash${hasV ? ",v" : ""} FROM audit ORDER BY seq`).all() as (ExportEntry & { v?: number | null })[])
    .map(({ v, ...e }) => (v && v !== 1 ? { ...e, v } : e)) as ExportEntry[];
  const last = entries.at(-1);
  const body: Omit<Checkpoint, "sig"> = { seq: last?.seq ?? 0, head_hash: last?.entry_hash ?? "0".repeat(64), entry_count: entries.length, time: now, kid: key.kid, alg: "Ed25519" };
  const sig = sign(null, checkpointMessage(body), key.privateKey).toString("base64url");
  return { format: EXPORT_FORMAT, exported_at: now, public_key: { kid: key.kid, pub: key.pub }, entries: entries.map((e) => ({ ...e })), checkpoint: { ...body, sig } };
}

// CLI: node --disable-warning=ExperimentalWarning server/security/auditexport.ts [dataDir=data] [out=Saved/audit/export-<stamp>.json]
// Writes <out>, <out>.pub (the anchor public key) and <out>.pin.json (pin for later rollback detection). Verify anywhere with:
//   node verifier/verify-audit.ts <out> --public-key <out>.pub [--pin <older>.pin.json]
if (import.meta.main) {
  const { mkdirSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const { openDb } = await import("../store/db.ts");
  const dataDir = process.argv[2] ?? "data";
  const out = process.argv[3] ?? join("Saved", "audit", `export-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const key = loadAuditKey(dataDir);
  const x = exportAudit(openDb(join(dataDir, "santo.db")), key);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(x, null, 2));
  writeFileSync(`${out}.pub`, key.pub + "\n");
  writeFileSync(`${out}.pin.json`, JSON.stringify({ seq: x.checkpoint.seq, head_hash: x.checkpoint.head_hash }) + "\n");
  console.log(`wrote ${out} (${x.entries.length} entries, head ${x.checkpoint.head_hash}); public key ${key.pub} (kid ${key.kid})`);
}
