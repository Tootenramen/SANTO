// Offline verifier for SANTO audit exports (SEC-3). Standalone on purpose: Node standard library only, imports nothing
// from the server, so an auditor can copy this one file and run it on an air-gapped machine.
//
//   node verifier/verify-audit.ts <export.json> --public-key <key> [--pin <pin.json>] [--json]
//
// <key> is the raw Ed25519 public key (base64url, as printed by `scripts/audit-export.ts`) or a file containing it or a PEM.
// The key embedded in the export is IGNORED for trust: anyone can re-sign a forged export with their own key.
// <pin.json> is {"seq": n, "head_hash": "..."} from an earlier export; it detects rollback to an older export and tail truncation.
// Entry formats: v1 (no "v" field) hashes `${prev}|${ts}|${actor}|${action}|${data_json}`; v2 ("v": 2) hashes
// JSON.stringify([prev, ts, actor, action, data_json]). A chain may switch v1 -> v2 once, never back.
// Exit code 0 = every check passed, 1 = at least one failed, 2 = usage error.
import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";

const FORMAT = "santo.audit-export/1";
const DOMAIN = "santo.audit-checkpoint/1\n";
const GENESIS = "0".repeat(64);
const HEX64 = /^[0-9a-f]{64}$/;

export type Check = { name: string; ok: boolean; detail: string };
export type Verdict = { ok: boolean; checks: Check[]; entries: number; head: string };
export type Pin = { seq: number; head_hash: string };

/** Accepts raw base64url (32 bytes), PEM (SPKI), or a KeyObject. */
export function parsePublicKey(k: string | KeyObject): KeyObject {
  if (typeof k !== "string") return k;
  const t = k.trim();
  if (t.startsWith("-----BEGIN")) return createPublicKey(t);
  const raw = Buffer.from(t, "base64url");
  if (raw.length !== 32) throw new Error("public key must be 32 raw bytes (base64url) or a PEM");
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
}

function kidOf(k: KeyObject): string {
  return createHash("sha256").update(Buffer.from(k.export({ format: "jwk" }).x!, "base64url")).digest("hex").slice(0, 16);
}

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const isStr = (v: unknown): v is string => typeof v === "string";

/** Rejects JSON with duplicate object keys (JSON.parse silently keeps the last one, which lets two readers disagree). */
export function parseStrict(text: string): unknown {
  let i = 0;
  const ws = () => { while (i < text.length && " \t\n\r".includes(text[i]!)) i++; };
  const fail = (m: string): never => { throw new Error(`${m} at offset ${i}`); };
  const str = (): string => {
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail("unterminated string");
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const val = (depth: number): void => {
    if (depth > 64) fail("nesting too deep");
    ws();
    const c = text[i];
    if (c === "{") {
      i++; ws();
      const seen = new Set<string>();
      if (text[i] === "}") { i++; return; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected key");
        const k = str();
        if (seen.has(k)) fail(`duplicate key "${k}"`);
        seen.add(k);
        ws();
        if (text[i++] !== ":") fail("expected :");
        val(depth + 1); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; return; }
        fail("expected , or }");
      }
    }
    if (c === "[") {
      i++; ws();
      if (text[i] === "]") { i++; return; }
      for (;;) {
        val(depth + 1); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return; }
        fail("expected , or ]");
      }
    }
    if (c === '"') { str(); return; }
    const m = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 400));
    if (!m) fail("unexpected token");
    i += m![0].length;
  };
  val(0); ws();
  if (i !== text.length) fail("trailing data");
  return JSON.parse(text);
}

export function verifyExport(input: string | unknown, publicKey: string | KeyObject, pin?: Pin): Verdict {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => { checks.push({ name, ok, detail }); return ok; };
  const done = (head = ""): Verdict => ({ ok: checks.length > 0 && checks.every((c) => c.ok), checks, entries: Array.isArray((x as { entries?: unknown })?.entries) ? (x as { entries: unknown[] }).entries.length : 0, head });

  let x: Record<string, unknown> = {};
  try { x = (typeof input === "string" ? parseStrict(input) : input) as Record<string, unknown>; }
  catch (e) { add("parse", false, (e as Error).message); return done(); }
  if (!add("parse", !!x && typeof x === "object" && !Array.isArray(x), "export is a JSON object")) return done();
  if (!add("format", x.format === FORMAT, `format ${JSON.stringify(x.format)} (want ${FORMAT})`)) return done();

  let key: KeyObject;
  try { key = parsePublicKey(publicKey); } catch (e) { add("key", false, (e as Error).message); return done(); }
  const kid = kidOf(key);

  // Chain.
  const entries = x.entries;
  if (!add("entries", Array.isArray(entries), "entries is an array")) return done();
  let prev = GENESIS, lastSeq = 0, chainOk = true, sawV2 = false, detail = `${(entries as unknown[]).length} entries, chain intact`;
  for (const [n, e] of (entries as Record<string, unknown>[]).entries()) {
    const shapeOk = e && typeof e === "object" && isInt(e.seq) && isInt(e.ts) && isStr(e.actor) && isStr(e.action) && isStr(e.data_json) &&
      isStr(e.prev_hash) && isStr(e.entry_hash) && HEX64.test(e.entry_hash) && (e.v === undefined || e.v === 1 || e.v === 2);
    if (!shapeOk) { chainOk = false; detail = `entry #${n} malformed`; break; }
    const v2 = e.v === 2;
    // Formats only move forward: once a v2 row appears, a later v1 row is a downgrade and is refused.
    if (sawV2 && !v2) { chainOk = false; detail = `entry seq ${e.seq} is v1 after a v2 entry (format downgrade)`; break; }
    sawV2 ||= v2;
    // The v1 preimage joins fields with "|" and does not escape them, so a "|" inside actor or action would make two different
    // entries hash alike (reattribution without breaking the chain). Such entries are refused rather than trusted. The v2
    // preimage is a JSON array, where quoting delimits every field, so any character is safe there.
    if (!v2 && ((e.actor as string).includes("|") || (e.action as string).includes("|"))) { chainOk = false; detail = `entry seq ${e.seq} has "|" in actor/action (ambiguous preimage)`; break; }
    if ((e.seq as number) <= lastSeq) { chainOk = false; detail = `entry #${n} seq ${e.seq} not increasing`; break; }
    if (e.prev_hash !== prev) { chainOk = false; detail = `entry seq ${e.seq} prev_hash does not link to the previous entry`; break; }
    const want = createHash("sha256").update(v2 ? JSON.stringify([prev, e.ts, e.actor, e.action, e.data_json]) : `${prev}|${e.ts}|${e.actor}|${e.action}|${e.data_json}`).digest("hex");
    if (want !== e.entry_hash) { chainOk = false; detail = `entry seq ${e.seq} hash mismatch (content edited)`; break; }
    try { JSON.parse(e.data_json as string); } catch { chainOk = false; detail = `entry seq ${e.seq} data_json is not JSON`; break; }
    prev = e.entry_hash as string; lastSeq = e.seq as number;
  }
  add("chain", chainOk, detail);

  // Checkpoint: signed by the anchor key, covers exactly the chain that is present.
  const c = x.checkpoint as Record<string, unknown> | undefined;
  const cpShape = !!c && isInt(c.seq) && isStr(c.head_hash) && isInt(c.entry_count) && isInt(c.time) && isStr(c.kid) && c.alg === "Ed25519" && isStr(c.sig);
  if (add("checkpoint-shape", cpShape, cpShape ? "checkpoint present" : "checkpoint missing or malformed")) {
    const cp = c as { seq: number; head_hash: string; entry_count: number; time: number; kid: string; alg: string; sig: string };
    add("checkpoint-kid", cp.kid === kid, `checkpoint kid ${cp.kid}, anchor key kid ${kid}`);
    const msg = Buffer.from(DOMAIN + JSON.stringify([cp.alg, cp.kid, cp.seq, cp.head_hash, cp.entry_count, cp.time]), "utf8");
    let sigOk = false;
    try { sigOk = edVerify(null, msg, key, Buffer.from(cp.sig, "base64url")); } catch { sigOk = false; }
    add("checkpoint-signature", sigOk, sigOk ? "Ed25519 signature valid for the anchor key" : "signature does not verify against the anchor key");
    // Coverage is only meaningful over an intact chain; a broken chain has already failed above.
    if (chainOk) {
    const covers = cp.head_hash === prev && cp.seq === lastSeq && cp.entry_count === (entries as unknown[]).length;
    add("checkpoint-covers-chain", covers, covers ? `covers seq ${cp.seq}, ${cp.entry_count} entries` :
      `checkpoint {seq ${cp.seq}, count ${cp.entry_count}} vs chain {seq ${lastSeq}, count ${(entries as unknown[]).length}}: entries added, removed or truncated`);
    }
  }

  // Pin: an earlier observed head must still be in this chain (no rollback, no rewrite of history before it).
  if (pin) {
    const at = (entries as { seq: number; entry_hash: string }[]).find((e) => e.seq === pin.seq);
    add("pin", !!at && at.entry_hash === pin.head_hash, at ? (at.entry_hash === pin.head_hash ? `pinned seq ${pin.seq} matches` : `pinned seq ${pin.seq} hash differs: history rewritten`) : `pinned seq ${pin.seq} absent: export rolled back or truncated`);
  } else {
    add("pin", true, "no pin supplied: rollback to an older, validly signed export is NOT detectable");
  }
  return done(prev);
}

function main(argv: string[]): number {
  const args = [...argv];
  const take = (flag: string) => { const i = args.indexOf(flag); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  const keyArg = take("--public-key"), pinArg = take("--pin");
  const json = args.includes("--json");
  const file = args.filter((a) => a !== "--json")[0];
  if (!file || !keyArg) { console.error("usage: node verifier/verify-audit.ts <export.json> --public-key <base64url|file> [--pin <pin.json>] [--json]"); return 2; }
  let key = keyArg;
  try { key = readFileSync(keyArg, "utf8"); } catch { /* not a file: the key itself */ }
  const pin = pinArg ? (JSON.parse(readFileSync(pinArg, "utf8")) as Pin) : undefined;
  const v = verifyExport(readFileSync(file, "utf8"), key, pin);
  if (json) console.log(JSON.stringify(v, null, 2));
  else {
    for (const c of v.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name.padEnd(24)} ${c.detail}`);
    console.log(v.ok ? `VERIFIED  ${v.entries} entries, head ${v.head}` : "REJECTED");
  }
  return v.ok ? 0 : 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
