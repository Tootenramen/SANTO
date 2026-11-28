// PAR-5 proof-carrying actions: a signed, offline-verifiable receipt for one run. It binds what ran (workflow version and the
// sha256 of the exact definition the run used), what triggered it (event id + sha256 of the stored raw bytes), what each step
// did (status + sha256 of its recorded input/output, which are already secret-masked), who decided each approval, and the
// audit-chain entry hashes for every audit row TAGGED with this run (data.run == run id; every engine/approval row uses that
// key), so a full signed audit export can corroborate it.
// The signature is Ed25519 with the audit key (server/security/auditexport.ts), over a domain tag + canonical JSON.
// verifyReceipt needs only node:crypto and a public key the CALLER supplies (the key id in a receipt is a hint, never trusted).
import { createHash, createPublicKey, sign, verify } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { canon } from "./db.ts";
import type { AuditKey } from "../security/auditexport.ts";

export const RECEIPT_FORMAT = "santo.run-receipt/1";
export const RECEIPT_DOMAIN = "santo.run-receipt/1\n";

const sha = (s: string | Uint8Array | null | undefined) => (s === null || s === undefined ? null : createHash("sha256").update(s).digest("hex"));

export type ReceiptBody = {
  format: string; issued_at: number;
  run: { id: string; workflow_id: string; workflow_version: number | null; workflow_sha256: string | null; event_id: string | null; event_sha256: string | null; status: string; error: string | null; triggered_by: string | null; created_at: number; finished_at: number | null };
  steps: { idx: number; id: string; type: string; status: string; input_sha256: string | null; output_sha256: string | null; error: string | null }[];
  /** Approval binding (additive, present only when the approval previewed requests): sha256 of the preview the approver saw and the
   *  request digests it covered; the engine refuses to send a covered request whose digest differs (it re-asks instead). */
  approvals: { id: string; step_idx: number; status: string; decided_by: string | null; decided_at: number | null; kind?: string; binding?: string; preview_sha256?: string; covers?: { step: string; digest: string }[] }[];
  audit: { seq: number; action: string; entry_hash: string }[];
  chain_head: { seq: number; entry_hash: string };
};
export type Receipt = ReceiptBody & { signature: { alg: "Ed25519"; kid: string; sig: string } };

export function receiptMessage(body: ReceiptBody): Buffer { return Buffer.from(RECEIPT_DOMAIN + canon(body), "utf8"); }

/** Build and sign a receipt for a run, or undefined if there is no such run. */
export function issueReceipt(db: DatabaseSync, runId: string, key: AuditKey, now = Date.now()): Receipt | undefined {
  const r = db.prepare("SELECT id,workflow_id,workflow_version,wf_json,event_id,status,error,triggered_by,created_at,finished_at FROM runs WHERE id=?").get(runId) as Record<string, unknown> | undefined;
  if (!r) return undefined;
  const ev = r.event_id ? (db.prepare("SELECT body_sha256 FROM events WHERE id=?").get(r.event_id as string) as { body_sha256: string } | undefined) : undefined;
  const steps = (db.prepare("SELECT idx,step_id,type,status,input_json,output_json,error FROM run_steps WHERE run_id=? ORDER BY idx").all(runId) as Record<string, unknown>[])
    .map((s) => ({ idx: s.idx as number, id: s.step_id as string, type: s.type as string, status: s.status as string, input_sha256: sha(s.input_json as string | null), output_sha256: sha(s.output_json as string | null), error: (s.error as string | null) ?? null }));
  const approvals = (db.prepare("SELECT * FROM approvals WHERE run_id=? ORDER BY requested_at, id").all(runId) as Record<string, unknown>[])
    .map((a) => {
      const base = { id: a.id as string, step_idx: a.step_idx as number, status: a.status as string, decided_by: (a.decided_by as string | null) ?? null, decided_at: (a.decided_at as number | null) ?? null };
      if (typeof a.preview_json !== "string") return base;
      const pv = JSON.parse(a.preview_json) as { binding?: string; items?: { step: string; digest: string }[] };
      return { ...base, kind: (a.kind as string | null) ?? "step", binding: pv.binding ?? "sha256/0", preview_sha256: sha(a.preview_json)!, covers: (pv.items ?? []).map((i) => ({ step: i.step, digest: i.digest })) };
    });
  const audit = (db.prepare("SELECT seq,action,entry_hash FROM audit WHERE json_extract(data_json,'$.run')=? ORDER BY seq").all(runId) as { seq: number; action: string; entry_hash: string }[]).map((a) => ({ ...a }));
  const head = db.prepare("SELECT seq,entry_hash FROM audit ORDER BY seq DESC LIMIT 1").get() as { seq: number; entry_hash: string } | undefined;
  const body: ReceiptBody = {
    format: RECEIPT_FORMAT, issued_at: now,
    run: { id: r.id as string, workflow_id: r.workflow_id as string, workflow_version: (r.workflow_version as number | null) ?? null, workflow_sha256: sha(r.wf_json as string | null), event_id: (r.event_id as string | null) ?? null,
      event_sha256: ev?.body_sha256 ?? null, status: r.status as string, error: (r.error as string | null) ?? null, triggered_by: (r.triggered_by as string | null) ?? null, created_at: r.created_at as number, finished_at: (r.finished_at as number | null) ?? null },
    steps, approvals, audit, chain_head: { seq: head?.seq ?? 0, entry_hash: head?.entry_hash ?? "0".repeat(64) },
  };
  return { ...body, signature: { alg: "Ed25519", kid: key.kid, sig: sign(null, receiptMessage(body), key.privateKey).toString("base64url") } };
}

/** Offline check. `publicKey` is the raw 32-byte Ed25519 key, base64url, obtained out of band (never from the receipt). */
export function verifyReceipt(receipt: unknown, publicKey: string): { ok: boolean; errors: string[] } {
  const x = receipt as Receipt;
  if (!x || typeof x !== "object" || x.format !== RECEIPT_FORMAT) return { ok: false, errors: ["not a santo run receipt"] };
  if (!x.signature || x.signature.alg !== "Ed25519" || typeof x.signature.sig !== "string") return { ok: false, errors: ["missing Ed25519 signature"] };
  const { signature, ...body } = x;
  let ok = false;
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" });
    ok = verify(null, receiptMessage(body as ReceiptBody), key, Buffer.from(signature.sig, "base64url"));
  } catch (e) { return { ok: false, errors: [`bad public key: ${(e as Error).message}`] }; }
  return ok ? { ok: true, errors: [] } : { ok: false, errors: ["signature does not match: the receipt was altered or signed by another key"] };
}

/** Recompute the hashes a receipt commits to from a run's stored records (e.g. after restoring a backup). */
export function stepDigest(inputJson: string | null, outputJson: string | null) { return { input_sha256: sha(inputJson), output_sha256: sha(outputJson) }; }
