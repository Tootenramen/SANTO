// PAR-5 proof: a run receipt is signed, verifies offline with only the public key, and any edit (a step's status, an
// approver, the event hash) or a different key fails verification. Its step hashes match the stored, masked records.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeApp, startAdmin } from "../../tests/helpers.ts";
import { verifyReceipt, RECEIPT_FORMAT } from "./receipt.ts";
import { loadAuditKey } from "../security/auditexport.ts";
import { tmp } from "../../tests/helpers.ts";

test("run receipts: signed over the run, its steps, approvals and audit hashes; tamper-evident; verifiable offline", async () => {
  const dataDir = tmp();
  const app = makeApp({ dataDir });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, { id: "l", type: "log", message: "done {{ event.body.n }}" }] }).ok, true);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"n":7}'), authReason: "t", source: "t" });
  await app.engine.idle();
  const apr = app.db.prepare("SELECT id, run_id FROM approvals").get() as { id: string; run_id: string };
  assert.equal(app.engine.decide(apr.id, "approved", "carol").ok, true);
  await app.engine.idle();
  const admin = await startAdmin(app, "boot");
  try {
    const res = await fetch(`${admin.url}/api/runs/${apr.run_id}/receipt`, { headers: { authorization: "Bearer boot" } });
    assert.equal(res.status, 200);
    const rc = (await res.json()) as any;
    assert.equal(rc.format, RECEIPT_FORMAT);
    assert.equal(rc.run.status, "succeeded");
    assert.equal(rc.run.event_sha256, createHash("sha256").update('{"n":7}').digest("hex"));
    assert.deepEqual(rc.steps.map((s: any) => `${s.id}:${s.status}`), ["ask:succeeded", "l:succeeded"]);
    assert.deepEqual(rc.approvals.map((a: any) => `${a.status}:${a.decided_by}`), ["approved:carol"]);
    assert.ok(rc.audit.some((a: any) => a.action === "approval.approved") && rc.audit.every((a: any) => /^[a-f0-9]{64}$/.test(a.entry_hash)));
    const stored = app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='l'").get(apr.run_id) as { output_json: string };
    assert.equal(rc.steps[1].output_sha256, createHash("sha256").update(stored.output_json).digest("hex"));
    // Offline: only the public key, obtained out of band from the data dir's audit key.
    const pub = loadAuditKey(dataDir).pub;
    assert.deepEqual(verifyReceipt(rc, pub), { ok: true, errors: [] });
    for (const edit of [(r: any) => { r.steps[1].status = "failed"; }, (r: any) => { r.approvals[0].decided_by = "mallory"; }, (r: any) => { r.run.event_sha256 = "0".repeat(64); }]) {
      const t = structuredClone(rc); edit(t);
      assert.equal(verifyReceipt(t, pub).ok, false);
    }
    assert.equal(verifyReceipt(rc, loadAuditKey(tmp()).pub).ok, false, "another key does not verify it");
    assert.equal(verifyReceipt({ format: "x" }, pub).ok, false);
    assert.equal((await fetch(`${admin.url}/api/runs/run_00/receipt`, { headers: { authorization: "Bearer boot" } })).status, 404);
  } finally { await admin.close(); }
});

test("verify-receipt CLI: exit 0 on a valid receipt, 1 on a tampered one, 2 on bad usage", async () => {
  const { spawnSync } = await import("node:child_process");
  const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const dataDir = tmp();
  const app = makeApp({ dataDir });
  const hook = app.createHook({ name: "h", auth: "none" });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "l", type: "log", message: "x" }] });
  const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  const rc = app.receipt(ev.runs[0]!)!;
  const good = join(dataDir, "good.json"), bad = join(dataDir, "bad.json");
  writeFileSync(good, JSON.stringify(rc));
  writeFileSync(bad, JSON.stringify({ ...rc, run: { ...rc.run, status: "failed" } }));
  const pub = loadAuditKey(dataDir).pub;
  const run = (...a: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "scripts/verify-receipt.ts", ...a], { encoding: "utf8" });
  const ok = run(good, pub);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /^VALID run run_/);
  assert.equal(run(bad, pub).status, 1);
  assert.equal(run(good).status, 2);
});

test("receipt format is pinned: a fixed body signed with the RFC 8032 test key verifies against this exact signature", () => {
  // If this fails, canon() or the receipt message changed and every receipt already issued would stop verifying:
  // bump RECEIPT_FORMAT instead of editing this vector.
  const pub = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo";
  const body = { format: RECEIPT_FORMAT, issued_at: 1800000000000, run: { id: "run_0001", workflow_id: "w", workflow_version: 1, workflow_sha256: "a".repeat(64), event_id: "evt_0001", event_sha256: "b".repeat(64), status: "succeeded", error: null, triggered_by: null, created_at: 1, finished_at: 2 },
    steps: [{ idx: 0, id: "l", type: "log", status: "succeeded", input_sha256: "c".repeat(64), output_sha256: "d".repeat(64), error: null }], approvals: [], audit: [{ seq: 3, action: "run.succeeded", entry_hash: "e".repeat(64) }], chain_head: { seq: 3, entry_hash: "e".repeat(64) } };
  const sig = "z5LRTAc34Uzo_xfCWfzJAOVYTxw41QIPvTOXWznoZ-CrPpLw5VlZo2HD_IlF7nnuEfmlc20uwT-x5GDgBwOICw";
  assert.deepEqual(verifyReceipt({ ...body, signature: { alg: "Ed25519", kid: "rfc8032-1", sig } }, pub), { ok: true, errors: [] });
});

test("receipts carry approval binding: the preview the approver saw (sha256) and the request digests it covered; edits break the signature", async () => {
  const { listen } = await import("../../tests/helpers.ts");
  const target = await listen((_req, res) => res.end("{}"));
  const dataDir = tmp();
  const app = makeApp({ dataDir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "isolate?" },
      { id: "iso", type: "http", method: "POST", url: `${target.url}/isolate/{{ event.body.host }}` },
    ] }).ok, true);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"host":"web-01"}'), authReason: "t", source: "t" });
    await app.engine.idle();
    const apr = app.db.prepare("SELECT id, run_id, preview_json FROM approvals").get() as { id: string; run_id: string; preview_json: string };
    assert.equal(app.engine.decide(apr.id, "approved", "carol").ok, true);
    await app.engine.idle();
    const rc = app.receipt(apr.run_id) as any;
    const a = rc.approvals[0];
    assert.equal(a.preview_sha256, createHash("sha256").update(apr.preview_json).digest("hex"));
    assert.deepEqual(a.covers.map((c: { step: string }) => c.step), ["iso"]);
    assert.equal(a.binding, "hmac-sha256/1", "keyed digests, so a viewer cannot dictionary-attack secrets out of them");
    assert.match(a.covers[0].digest, /^[a-f0-9]{64}$/);
    const pub = loadAuditKey(dataDir).pub;
    assert.equal(verifyReceipt(rc, pub).ok, true);
    const forged = structuredClone(rc); forged.approvals[0].covers[0].digest = "0".repeat(64);
    assert.equal(verifyReceipt(forged, pub).ok, false, "the covered digests are signed");
  } finally { await target.close(); }
});
