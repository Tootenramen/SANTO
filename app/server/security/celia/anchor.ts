// Anchor the CELIA audit head: an Ed25519-signed checkpoint {line, head, time, kid} made with the install's audit key
// (the same key that signs the SANTO audit export). A hash chain alone cannot detect a full-file rewrite; a signed head the
// operator keeps elsewhere can. verifyAnchor takes the public key from the CALLER (an anchor never vouches for its own key).
import { createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { keyInfo, type AuditKey } from "../auditexport.ts";
import { verifyFile } from "./audit.ts";

export const ANCHOR_FORMAT = "santo.celia-anchor/1";
const DOMAIN = "santo.celia-anchor/1\n";
export type Anchor = { format: string; line: number; head: string; time: number; kid: string; sig: string };

const message = (a: Omit<Anchor, "sig">) => Buffer.from(DOMAIN + JSON.stringify([a.kid, a.line, a.head, a.time]), "utf8");

/** Sign the current head of a (verified) CELIA audit file. Refuses a broken chain: never anchor a lie. */
export function makeAnchor(auditPath: string, key: AuditKey, now = Date.now()): Anchor {
  const v = verifyFile(auditPath);
  if (!v.ok) throw new Error(`audit is broken at line ${v.brokenAtLine}: ${v.reason}`);
  const body = { format: ANCHOR_FORMAT, line: v.count, head: v.head, time: now, kid: key.kid };
  return { ...body, sig: sign(null, message(body), key.privateKey).toString("base64url") };
}

export type AnchorVerdict = { ok: boolean; reason?: string };
/** pub = raw 32-byte Ed25519 key, base64url (as printed by the export CLI). Detects rewrite, truncation below the anchor, and a forged anchor. */
export function verifyAnchor(auditPath: string, anchor: unknown, pub: string): AnchorVerdict {
  try {
    const a = anchor as Anchor;
    if (!a || a.format !== ANCHOR_FORMAT || !Number.isSafeInteger(a.line) || typeof a.head !== "string" || typeof a.sig !== "string" || typeof a.kid !== "string") return { ok: false, reason: "malformed anchor" };
    const pk: KeyObject = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pub }, format: "jwk" });
    if (keyInfo(pk).kid !== a.kid) return { ok: false, reason: "anchor was made by a different key" };
    if (!verify(null, message(a), pk, Buffer.from(a.sig, "base64url"))) return { ok: false, reason: "signature does not verify" };
    const v = verifyFile(auditPath);
    if (!v.ok) return { ok: false, reason: `chain broken at line ${v.brokenAtLine}: ${v.reason}` };
    if (v.count < a.line) return { ok: false, reason: `file has ${v.count} entries, anchor was at ${a.line} (truncated)` };
    const lines = readFileSync(auditPath, "utf8").trimEnd().split("\n");
    const at = a.line === 0 ? "0".repeat(64) : (JSON.parse(lines[a.line - 1]!) as { hash: string }).hash;
    return at === a.head ? { ok: true } : { ok: false, reason: `entry ${a.line} differs from the anchored head (history rewritten)` };
  } catch (e) { return { ok: false, reason: `error: ${(e as Error).message}` }; }
}

// CLI: anchor.ts make <dataDir> [out]            sign the current head (writes the anchor JSON to out or stdout)
//      anchor.ts verify <dataDir> <anchor> <pub> check the audit file against an anchor and the operator's public key (exit 0 ok, 1 not)
if (process.argv[1]?.endsWith("anchor.ts") && (process.argv[2] === "make" || process.argv[2] === "verify")) {
  const [, , cmd, dir, a3, a4] = process.argv;
  const { join } = await import("node:path");
  if (!dir) { console.error("usage: anchor.ts make <dataDir> [out] | verify <dataDir> <anchor.json> <pub>"); process.exit(2); }
  const path = join(dir, "celia_audit.jsonl");
  if (cmd === "make") {
    const { loadAuditKey } = await import("../auditexport.ts");
    const key = loadAuditKey(dir);
    const json = JSON.stringify(makeAnchor(path, key)) + "\n";
    if (a3) (await import("node:fs")).writeFileSync(a3, json); else process.stdout.write(json);
    console.error(`anchored; public key ${key.pub} (kid ${key.kid}). Keep the anchor and the key where this machine cannot change them.`);
  } else {
    if (!a3 || !a4) { console.error("usage: anchor.ts verify <dataDir> <anchor.json> <pub>"); process.exit(2); }
    const v = verifyAnchor(path, JSON.parse(readFileSync(a3, "utf8")), a4);
    console.log(v.ok ? "OK" : `NOT OK: ${v.reason}`);
    process.exit(v.ok ? 0 : 1);
  }
}
