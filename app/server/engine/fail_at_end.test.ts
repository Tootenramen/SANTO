// Two independent response actions behind one approval: the first failing must not stop the second, and the run must still
// say it failed.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

test("fail_at_end: later steps still run, the run ends failed, and its case says so", async () => {
  const sent: string[] = [];
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { sent.push(req.url ?? ""); res.writeHead(req.url === "/contain" ? 500 : 200); res.end("{}"); }); });
  const app = makeApp();
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const post = (id: string, more: object = {}) => ({ id, type: "http", method: "POST", url: `${mock.url}/${id}`, ...more });
    const wf = (steps: object[]) => ({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: [`127.0.0.1:${mock.port}`] }, steps });
    const both = { continue_on_error: true, fail_at_end: true };
    assert.deepEqual(app.saveWorkflow(wf([{ id: "open", type: "case", title: "alert", severity: "high" }, { id: "ok", type: "approval", message: "go?" }, post("contain", both), post("suspend")])).errors, []);
    const go = async (decision: "approved" = "approved") => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, decision, "dana");
      await app.engine.idle();
      return run;
    };
    const run = await go();
    assert.deepEqual(sent, ["/contain", "/suspend"]);
    const row = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as { status: string; error: string };
    assert.equal(row.status, "failed");
    assert.match(row.error, /^contain: .*\(fail_at_end: the steps after it still ran\)$/);
    const count = (sql: string) => (app.db.prepare(sql).get(run) as { n: number }).n;
    assert.equal(count("SELECT COUNT(*) AS n FROM dead_letters WHERE run_id=?"), 1);
    assert.equal(count("SELECT COUNT(*) AS n FROM case_timeline WHERE kind='run_failed' AND json_extract(data_json,'$.run')=?"), 1);

    // A later rejection ends the run as rejected, and the case still hears about the failure before it.
    assert.deepEqual(app.saveWorkflow(wf([{ id: "open", type: "case", title: "alert", severity: "high" }, { id: "ok", type: "approval", message: "go?" }, post("contain", both), { id: "again", type: "approval", message: "and?" }])).errors, []);
    const second = await go();
    app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(second) as { id: string }).id, "rejected", "dana");
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(second) as { status: string }).status, "rejected");
    assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM case_timeline WHERE kind='run_failed' AND json_extract(data_json,'$.run')=?").get(second) as { n: number }).n, 1);

    // A later failure that stops the run keeps the earlier one in the error and in the case note.
    assert.deepEqual(app.saveWorkflow(wf([{ id: "open", type: "case", title: "alert", severity: "high" }, { id: "ok", type: "approval", message: "go?" }, post("contain", both), { ...post("hard"), url: mock.url + "/contain" }])).errors, []);
    const third = await go();
    const last = app.db.prepare("SELECT error FROM runs WHERE id=?").get(third) as { error: string };
    assert.match(last.error, /^contain: .*; then hard: /);
    assert.match((app.db.prepare("SELECT data_json FROM case_timeline WHERE kind='run_failed' AND json_extract(data_json,'$.run')=?").get(third) as { data_json: string }).data_json, /contain: /);
    const dryHard = await app.engine.dryRun(wf([{ id: "bad", type: "action", action: "nope.nothing", ...both }, { id: "hard", type: "action", action: "nope.nothing" }]) as never, { id: "evt_x", hook: hook.id, method: "POST", content_type: "application/json", body: {}, headers: {}, query: {}, received_at: 0, raw_sha256: "0".repeat(64) });
    assert.match(String(dryHard.error), /^bad: .*; then hard: /);

    // A dry run ends the same way, and sends nothing.
    const before = sent.length;
    const dry = await app.engine.dryRun(wf([{ id: "bad", type: "action", action: "nope.nothing", ...both }, { id: "after", type: "log", message: "went on" }]) as never, { id: "evt_x", hook: hook.id, method: "POST", content_type: "application/json", body: {}, headers: {}, query: {}, received_at: 0, raw_sha256: "0".repeat(64) });
    assert.deepEqual([dry.outcome, dry.steps.map((s) => s.id), sent.length], ["failed", ["bad", "after"], before]);

    for (const [bad, why] of [
      [post("x", { fail_at_end: true }), /needs continue_on_error/],
      [post("x", { continue_on_error: true, fail_at_end: "yes" }), /must be true or false/],
      [{ id: "p", type: "parallel", branches: [post("y", both)] }, /top-level steps/],
    ] as const) assert.match(app.saveWorkflow(wf([bad])).errors.join("; "), why);
  } finally { await mock.close(); }
});
