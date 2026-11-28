// Offline verifier for SANTO run receipts (PAR-5 proof-carrying actions). Standalone on purpose: Node standard library plus the
// sibling verify-audit.ts, nothing from the server, so an auditor can copy these two files and run them on an air-gapped machine.
//
//   node verifier/verify-receipt.ts <receipt.json> --public-key <key> [--audit <export.json> [--pin <pin.json>]] [--json]
//
// <key> is the raw Ed25519 audit public key (base64url) or a file containing it or a PEM, obtained out of band. The receipt's kid is
// a hint and is never trusted. With --audit, the export is verified first (same key), then every audit row the receipt names must
// be in it with the same seq, action and hash, and the receipt's chain head must be in it: the run's history is in the chain.
// Message: "santo.run-receipt/1\n" + canonical JSON of the receipt without `signature` (keys sorted, undefined dropped).
// The format is frozen; a change means a new format string, never an edit. Exit code 0 = verified, 1 = rejected, 2 = usage error.
import { verify as edVerify } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { parsePublicKey, parseStrict, verifyExport } from "./verify-audit.ts";
import type { Check, Pin } from "./verify-audit.ts";

const FORMAT = "santo.run-receipt/1";
const DOMAIN = "santo.run-receipt/1\n";
const HEX64 = /^[0-9a-f]{64}$/;

export type ReceiptVerdict = { ok: boolean; checks: Check[]; run: string | null };

/** Canonical JSON, byte-identical to the server's canon(): object keys sorted by UTF-16 code unit, undefined members dropped. */
export function canon(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(",")}}`;
}

type Step = { idx: number; id: string; type: string; status: string; input_sha256: string | null; output_sha256: string | null };
type Approval = { id: string; step_idx: number; status: string; decided_by: string | null; decided_at: number | null };
type AuditRef = { seq: number; action: string; entry_hash: string };

export function verifyReceipt(input: string | unknown, publicKey: string | KeyObject, audit?: { export: string | unknown; pin?: Pin }): ReceiptVerdict {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => { checks.push({ name, ok, detail }); return ok; };
  let x: Record<string, unknown> = {};
  const done = (): ReceiptVerdict => ({ ok: checks.length > 0 && checks.every((c) => c.ok), checks, run: typeof (x.run as { id?: unknown })?.id === "string" ? (x.run as { id: string }).id : null });

  try { x = (typeof input === "string" ? parseStrict(input) : input) as Record<string, unknown>; } catch (e) { add("parse", false, (e as Error).message); return done(); }
  if (!add("parse", !!x && typeof x === "object" && !Array.isArray(x), "receipt is a JSON object")) return done();
  if (!add("format", x.format === FORMAT, `format ${JSON.stringify(x.format)} (want ${FORMAT})`)) return done();

  let key: KeyObject;
  try { key = parsePublicKey(publicKey); } catch (e) { add("key", false, (e as Error).message); return done(); }
  const { signature, ...body } = x as { signature?: { alg?: unknown; sig?: unknown } } & Record<string, unknown>;
  if (!add("signature-present", !!signature && signature.alg === "Ed25519" && typeof signature.sig === "string", "an Ed25519 signature is attached")) return done();
  let sigOk = false;
  try { sigOk = edVerify(null, Buffer.from(DOMAIN + canon(body), "utf8"), key, Buffer.from(signature!.sig as string, "base64url")); } catch { sigOk = false; }
  if (!add("signature", sigOk, sigOk ? "signed by the supplied audit key" : "does not match: altered, or signed by another key")) return done();

  // Internal consistency: a validly signed receipt from a buggy or older server must still say what it claims.
  const steps = Array.isArray(x.steps) ? (x.steps as Step[]) : null;
  const approvals = Array.isArray(x.approvals) ? (x.approvals as Approval[]) : null;
  const refs = Array.isArray(x.audit) ? (x.audit as AuditRef[]) : null;
  const head = x.chain_head as { seq?: unknown; entry_hash?: unknown } | undefined;
  const hashOk = (h: unknown) => h === null || (typeof h === "string" && HEX64.test(h));
  const objs = (a: unknown[] | null) => !!a && a.every((e) => !!e && typeof e === "object" && !Array.isArray(e));
  const shape = objs(steps) && objs(approvals) && objs(refs) && !!head && typeof head === "object" && typeof head.seq === "number" && typeof head.entry_hash === "string" && HEX64.test(head.entry_hash)
    && approvals!.every((a) => typeof a.status === "string" && Number.isInteger(a.step_idx))
    && steps!.every((s, i) => Number.isInteger(s.idx) && (i === 0 || s.idx > steps![i - 1]!.idx) && hashOk(s.input_sha256) && hashOk(s.output_sha256))
    && refs!.every((r, i) => Number.isInteger(r.seq) && HEX64.test(String(r.entry_hash)) && (i === 0 || r.seq > refs![i - 1]!.seq) && r.seq <= (head.seq as number));
  if (!add("shape", shape, shape ? `${steps!.length} step(s), ${approvals!.length} approval(s), ${refs!.length} audit row(s)` : "steps/approvals/audit/chain_head malformed, unordered, or newer than the chain head")) return done();

  const undecided = approvals!.filter((a) => (a.status === "approved" || a.status === "rejected") && (!a.decided_by || typeof a.decided_at !== "number"));
  add("approvals-attributed", undecided.length === 0, undecided.length ? `decided without a decider: ${undecided.map((a) => a.id).join(", ")}` : "every decided approval names who decided and when");
  const passed = steps!.filter((s) => s.type === "approval" && s.status === "succeeded");
  const unbacked = passed.filter((s) => !approvals!.some((a) => a.step_idx === s.idx && a.status === "approved"));
  add("approval-steps-backed", unbacked.length === 0, unbacked.length ? `approval step(s) passed with no approved decision: ${unbacked.map((s) => s.id).join(", ")}` : `${passed.length} passed approval step(s), each backed by an approved decision`);

  if (audit) {
    const v = verifyExport(audit.export, key, audit.pin);
    if (!add("audit-export", v.ok, v.ok ? `export verified (${v.entries} entries)` : `export rejected: ${v.checks.filter((c) => !c.ok).map((c) => c.name).join(", ")}`)) return done();
    const ex = (typeof audit.export === "string" ? parseStrict(audit.export) : audit.export) as { entries: { seq: number; action: string; entry_hash: string }[] };
    const bySeq = new Map(ex.entries.map((e) => [e.seq, e]));
    const missing = refs!.filter((r) => { const e = bySeq.get(r.seq); return !e || e.entry_hash !== r.entry_hash || e.action !== r.action; });
    add("audit-rows-in-chain", missing.length === 0, missing.length ? `not in the verified chain (or different): seq ${missing.map((r) => r.seq).join(", ")}` : `all ${refs!.length} audit row(s) are in the verified chain`);
    const hd = head!;
    const h = bySeq.get(hd.seq as number);
    add("chain-head-in-chain", !!h && h.entry_hash === hd.entry_hash, h ? (h.entry_hash === hd.entry_hash ? `chain head seq ${hd.seq} matches` : `chain head seq ${hd.seq} differs: history rewritten after the receipt`) : `chain head seq ${hd.seq} is not in the export (export older than the receipt?)`);
  } else add("audit-export", true, "no export supplied: the audit rows the receipt names are NOT checked against the chain");
  return done();
}

function main(argv: string[]): number {
  const args = [...argv];
  const take = (flag: string) => { const i = args.indexOf(flag); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  const keyArg = take("--public-key"), auditArg = take("--audit"), pinArg = take("--pin");
  const json = args.includes("--json");
  const file = args.filter((a) => a !== "--json")[0];
  if (!file || !keyArg) { console.error("usage: node verifier/verify-receipt.ts <receipt.json> --public-key <base64url|file> [--audit <export.json> [--pin <pin.json>]] [--json]"); return 2; }
  let key = keyArg;
  try { key = readFileSync(keyArg, "utf8"); } catch { /* not a file: the key itself */ }
  const audit = auditArg ? { export: readFileSync(auditArg, "utf8"), pin: pinArg ? (JSON.parse(readFileSync(pinArg, "utf8")) as Pin) : undefined } : undefined;
  const v = verifyReceipt(readFileSync(file, "utf8"), key, audit);
  if (json) console.log(JSON.stringify(v, null, 2));
  else {
    for (const c of v.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name.padEnd(24)} ${c.detail}`);
    console.log(v.ok ? `VERIFIED  run ${v.run}` : "REJECTED");
  }
  return v.ok ? 0 : 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
