// Standalone run-receipt verifier (security lane, verifier/verify-receipt.ts): signature over the frozen format, internal consistency
// (approvals attributed and backing every passed approval step), and corroboration against a verified, signed audit export.
import test from "node:test";
import assert from "node:assert/strict";
import { sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { canon as serverCanon } from "../store/db.ts";
import { loadAuditKey, exportAudit } from "./auditexport.ts";
import type { AuditKey } from "./auditexport.ts";
import { verifyReceipt, canon } from "../../verifier/verify-receipt.ts";
import { makeApp, tmp } from "../../tests/helpers.ts";

const DOMAIN = "santo.run-receipt/1\n";
const H = (c: string) => c.repeat(64);

function setup() {
  const dir = tmp();
  const app = makeApp({ dataDir: dir });
  const hook = app.createHook({ name: "edr" });
  app.audit.append("engine", "run.started", { run: "run_ab" });
  app.audit.append("operator", "approval.decided", { run: "run_ab", approval: "apr_1", status: "approved" });
  app.audit.append("engine", "run.succeeded", { run: "run_ab" });
  return { app, hook, key: loadAuditKey(dir), dir };
}

function receipt(app: ReturnType<typeof makeApp>, key: AuditKey, patch: (b: Record<string, unknown>) => void = () => {}) {
  const rows = app.db.prepare("SELECT seq,action,entry_hash FROM audit WHERE json_extract(data_json,'$.run')='run_ab' ORDER BY seq").all() as { seq: number; action: string; entry_hash: string }[];
  const head = app.db.prepare("SELECT seq,entry_hash FROM audit ORDER BY seq DESC LIMIT 1").get() as { seq: number; entry_hash: string };
  const body: Record<string, unknown> = {
    format: "santo.run-receipt/1", issued_at: 1_790_000_000_000,
    run: { id: "run_ab", workflow_id: "w", workflow_version: 1, workflow_sha256: H("a"), event_id: "evt_1", event_sha256: H("b"), status: "succeeded", error: null, triggered_by: null, created_at: 1, finished_at: 2 },
    steps: [
      { idx: 0, id: "triage", type: "ai", status: "succeeded", input_sha256: H("c"), output_sha256: H("d"), error: null },
      { idx: 1, id: "ok", type: "approval", status: "succeeded", input_sha256: H("e"), output_sha256: null, error: null },
      { idx: 2, id: "isolate", type: "http", status: "succeeded", input_sha256: H("f"), output_sha256: H("0"), error: null },
    ],
    approvals: [{ id: "apr_1", step_idx: 1, status: "approved", decided_by: "user:cy", decided_at: 3 }],
    audit: rows.map((r) => ({ ...r })),
    chain_head: { seq: head.seq, entry_hash: head.entry_hash },
  };
  patch(body);
  return { ...body, signature: { alg: "Ed25519", kid: key.kid, sig: sign(null, Buffer.from(DOMAIN + canon(body), "utf8"), key.privateKey).toString("base64url") } };
}

const failed = (v: ReturnType<typeof verifyReceipt>) => v.checks.filter((c) => !c.ok).map((c) => c.name);

test("verify-receipt: its canon is byte-identical to the server's (sorted keys, undefined dropped, nesting, unicode)", () => {
  const samples: unknown[] = [{ b: 1, a: [true, null, { z: "é ", y: undefined }] }, [], {}, "x\"y", 0.1, -0, { "é": 1, e: 2, E: 3, "10": 4, "9": 5 }];
  for (const s of samples) assert.equal(canon(s), serverCanon(s));
});

test("verify-receipt: a genuine receipt verifies, alone and against the signed audit export", () => {
  const { app, key } = setup();
  const r = receipt(app, key);
  const alone = verifyReceipt(JSON.stringify(r), key.pub);
  assert.equal(alone.ok, true, JSON.stringify(alone.checks));
  assert.match(alone.checks.find((c) => c.name === "audit-export")!.detail, /NOT checked/, "says what it did not check");
  const full = verifyReceipt(r, key.pub, { export: exportAudit(app.db, key) });
  assert.equal(full.ok, true, JSON.stringify(full.checks));
  assert.equal(full.run, "run_ab");
});

test("verify-receipt: tampering, a foreign key and inconsistent claims are each rejected for the right reason", () => {
  const { app, key } = setup();
  const other = loadAuditKey(tmp());
  const r = receipt(app, key);
  const edited = structuredClone(r) as typeof r & { approvals: { decided_by: string }[] };
  edited.approvals[0]!.decided_by = "user:mallory";
  assert.deepEqual(failed(verifyReceipt(edited, key.pub)), ["signature"], "an edited decider breaks the signature");
  assert.deepEqual(failed(verifyReceipt(r, other.pub)), ["signature"], "the embedded kid is never trusted");
  assert.deepEqual(failed(verifyReceipt(receipt(app, other), key.pub)), ["signature"], "re-signed by another key");
  assert.deepEqual(failed(verifyReceipt({ ...r, format: "santo.run-receipt/2" }, key.pub)), ["format"]);
  // Validly signed but self-contradictory (a buggy or hostile signer): still rejected.
  assert.deepEqual(failed(verifyReceipt(receipt(app, key, (b) => { (b.approvals as unknown[]).length = 0; }), key.pub)), ["approval-steps-backed"]);
  assert.deepEqual(failed(verifyReceipt(receipt(app, key, (b) => { (b.approvals as { decided_by: unknown }[])[0]!.decided_by = null; }), key.pub)), ["approvals-attributed"]);
  assert.deepEqual(failed(verifyReceipt(receipt(app, key, (b) => { (b.steps as unknown[]).reverse(); }), key.pub)), ["shape"]);
  assert.deepEqual(failed(verifyReceipt(receipt(app, key, (b) => { (b.steps as { input_sha256: string }[])[0]!.input_sha256 = "zz"; }), key.pub)), ["shape"]);
  for (const k of ["steps", "approvals", "audit"]) assert.deepEqual(failed(verifyReceipt(receipt(app, key, (b) => { (b[k] as unknown[]).push(null); }), key.pub)), ["shape"], `null in ${k} is rejected, not a crash`);
  assert.deepEqual(failed(verifyReceipt(receipt(app, key, (b) => { b.chain_head = null; }), key.pub)), ["shape"]);
});

test("verify-receipt: against the export, a fabricated audit row, a rewritten chain and a forged export are refused", () => {
  const { app, key } = setup();
  const exp = exportAudit(app.db, key);
  const fake = receipt(app, key, (b) => { (b.audit as { entry_hash: string }[])[0]!.entry_hash = H("9"); });
  assert.deepEqual(failed(verifyReceipt(fake, key.pub, { export: exp })), ["audit-rows-in-chain"]);
  const rewritten = receipt(app, key, (b) => { (b.chain_head as { entry_hash: string }).entry_hash = H("8"); });
  assert.deepEqual(failed(verifyReceipt(rewritten, key.pub, { export: exp })), ["chain-head-in-chain"]);
  const r = receipt(app, key);
  app.audit.append("operator", "later", {});
  const older = verifyReceipt(r, key.pub, { export: exp });
  assert.equal(older.ok, true, "an export at least as new as the receipt corroborates it");
  const stale = receipt(app, key); // head now includes "later", which the old export lacks
  assert.deepEqual(failed(verifyReceipt(stale, key.pub, { export: exp })), ["chain-head-in-chain"]);
  const forged = structuredClone(exp); forged.entries[0]!.actor = "someone";
  assert.deepEqual(failed(verifyReceipt(r, key.pub, { export: forged })), ["audit-export"]);
});

test("verify-receipt CLI: exit 0 verified, 1 rejected, 2 usage", () => {
  const { app, key } = setup();
  const d = tmp();
  writeFileSync(join(d, "r.json"), JSON.stringify(receipt(app, key)));
  writeFileSync(join(d, "x.json"), JSON.stringify(exportAudit(app.db, key)));
  writeFileSync(join(d, "k.pub"), key.pub + "\n");
  const cli = (...a: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "..", "..", "verifier", "verify-receipt.ts"), ...a], { encoding: "utf8" });
  const ok = cli(join(d, "r.json"), "--public-key", join(d, "k.pub"), "--audit", join(d, "x.json"));
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /VERIFIED {2}run run_ab/);
  assert.equal(cli(join(d, "r.json"), "--public-key", loadAuditKey(tmp()).pub).status, 1);
  assert.equal(cli(join(d, "r.json")).status, 2);
});

test("verify-receipt cross-check: core's pinned RFC 8032 vector and a real approved run both verify with the standalone verifier", async () => {
  const vector = { format: "santo.run-receipt/1", issued_at: 1800000000000, run: { id: "run_0001", workflow_id: "w", workflow_version: 1, workflow_sha256: H("a"), event_id: "evt_0001", event_sha256: H("b"), status: "succeeded", error: null, triggered_by: null, created_at: 1, finished_at: 2 },
    steps: [{ idx: 0, id: "l", type: "log", status: "succeeded", input_sha256: H("c"), output_sha256: H("d"), error: null }], approvals: [], audit: [{ seq: 3, action: "run.succeeded", entry_hash: H("e") }], chain_head: { seq: 3, entry_hash: H("e") },
    signature: { alg: "Ed25519", kid: "rfc8032-1", sig: "z5LRTAc34Uzo_xfCWfzJAOVYTxw41QIPvTOXWznoZ-CrPpLw5VlZo2HD_IlF7nnuEfmlc20uwT-x5GDgBwOICw" } };
  const v = verifyReceipt(vector, "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo");
  assert.equal(v.ok, true, JSON.stringify(v.checks));

  const dir = tmp();
  const app = makeApp({ dataDir: dir });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, { id: "l", type: "log", message: "done" }] }).errors, []);
  const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(ev.runs[0]!) as { id: string };
  assert.equal(app.engine.decide(apr.id, "approved", "user:cy").ok, true);
  await app.engine.idle();
  const key = loadAuditKey(dir);
  const real = app.receipt(ev.runs[0]!)!;
  const full = verifyReceipt(real, key.pub, { export: exportAudit(app.db, key) });
  assert.equal(full.ok, true, JSON.stringify(full.checks));
  assert.ok(full.checks.find((c) => c.name === "approval-steps-backed")!.detail.startsWith("1 passed approval step"), "the approval is in the receipt and backs the step");
});
