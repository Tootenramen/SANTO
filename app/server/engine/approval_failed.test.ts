// Nothing gets past an approval that nobody gave, including in a workflow stored before saving refused continue_on_error on one.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

test("an approval that cannot be prepared stops the run, also in a stored workflow that says continue_on_error", async () => {
  const sent: string[] = [];
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { sent.push(req.url ?? ""); res.end("{}"); }); });
  const app = makeApp();
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const wf = (approval: object) => ({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: [`127.0.0.1:${mock.port}`] }, steps: [
      { id: "ok", type: "approval", message: "go? {{ event.body.note }}", ...approval },
      { id: "act", type: "http", method: "POST", url: `${mock.url}/act` },
    ] });
    assert.match(app.saveWorkflow(wf({ continue_on_error: true })).errors.join("; "), /continue_on_error is not allowed on an approval/);

    // What an older version let in: written straight into the store.
    assert.deepEqual(app.saveWorkflow(wf({})).errors, []);
    const stored = JSON.parse((app.db.prepare("SELECT json FROM workflows WHERE id='w'").get() as { json: string }).json);
    stored.steps[0].continue_on_error = true;
    app.db.prepare("UPDATE workflows SET json=? WHERE id='w'").run(JSON.stringify(stored));

    const body = Buffer.from(JSON.stringify({ note: "x".repeat(1_000_001) }));
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body, authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const row = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as { status: string; error: string };
    assert.equal(row.status, "failed");
    assert.match(row.error, /^ok: /);
    assert.deepEqual(sent, []);

    const dry = await app.engine.dryRun(stored, { id: "evt_x", hook: hook.id, method: "POST", content_type: "application/json", body: { note: "x".repeat(1_000_001) }, headers: {}, query: {}, received_at: 0, raw_sha256: "0".repeat(64) });
    assert.deepEqual([dry.outcome, dry.steps.map((s) => s.id)], ["failed", ["ok"]]);
  } finally { await mock.close(); }
});
