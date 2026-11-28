// An approved containment that fails must show on the case, not only in the run list.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

test("a failed run is written onto the case it opened and the case it joined, once, with secrets masked", async () => {
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { res.writeHead(500); res.end("no"); }); });
  const app = makeApp();
  try {
    app.secrets.set("KEY", "fake-secret-0123456789");
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: [`127.0.0.1:${mock.port}`] }, steps: [
      { id: "open", type: "case", title: "host alert", severity: "high", correlate: { key: "{{ event.body.host }}" } },
      { id: "ok", type: "approval", message: "contain?" },
      { id: "contain", type: "http", method: "POST", url: `${mock.url}/contain?k={{ secrets.KEY }}` },
    ] }).errors, []);
    const go = async (n: number) => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ host: "FS-01", n })), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      return run;
    };
    const first = await go(1), second = await go(2);
    const cases = app.db.prepare("SELECT id FROM cases").all() as { id: string }[];
    assert.equal(cases.length, 1, "the second run joined the first run's case");
    const notes = app.db.prepare("SELECT data_json FROM case_timeline WHERE case_id=? AND kind='run_failed' ORDER BY seq").all(cases[0]!.id).map((r) => JSON.parse((r as { data_json: string }).data_json) as { run: string; error: string });
    assert.deepEqual(notes.map((x) => x.run), [first, second]);
    assert.match(notes[0]!.error, /^contain: /);
    assert.equal(JSON.stringify(notes).includes("fake-secret"), false);
  } finally { await mock.close(); }
});
