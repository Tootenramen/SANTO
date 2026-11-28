// What the record keeps when a source's word is not ours, and when a tolerated step fails.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

async function fire(app: ReturnType<typeof makeApp>, hook: string, body: unknown) {
  app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
  await app.engine.idle();
}

test("case severity: a source's CRITICAL stays critical; an unknown word becomes medium and the audit says so", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "sev", name: "sev", trigger: { hook: hook.id }, steps: [{ id: "c", type: "case", title: "{{ event.body.t }}", severity: "{{ event.body.s }}" }] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  for (const [t, s] of [["a", " CRITICAL "], ["b", "High"], ["c", "informational"]]) await fire(app, hook.id, { t, s });
  const got = Object.fromEntries((app.db.prepare("SELECT title,severity FROM cases").all() as { title: string; severity: string }[]).map((r) => [r.title, r.severity]));
  assert.deepEqual(got, { a: "critical", b: "high", c: "medium" });
  const audit = app.db.prepare("SELECT data_json FROM audit WHERE action='case.severity_replaced'").all() as { data_json: string }[];
  assert.equal(audit.length, 1, "only the replaced one is recorded");
  const d = JSON.parse(audit[0]!.data_json) as { given: string; used: string };
  assert.deepEqual([d.given, d.used], ["informational", "medium"]);
});

test("a tolerated http failure tells later steps its status, and nothing else from the response", async () => {
  const target = await listen((req, res) => { res.writeHead(Number(req.url!.slice(1))); res.end("secret-in-the-error-body"); });
  const app = makeApp();
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const saved = app.saveWorkflow({ id: "look", name: "look", trigger: { hook: hook.id }, steps: [
      { id: "lookup", type: "http", method: "GET", url: target.url + "/429", continue_on_error: true },
      { id: "missing", type: "log", message: "no record", when: "steps.lookup.output.status == 404" },
      { id: "broken", type: "log", message: "lookup failed with {{ steps.lookup.output.status }}", when: "steps.lookup.output.failed == true" },
    ] });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    await fire(app, hook.id, {});
    const steps = app.db.prepare("SELECT step_id,status,output_json FROM run_steps ORDER BY idx").all() as { step_id: string; status: string; output_json: string | null }[];
    assert.deepEqual(steps.map((s) => [s.step_id, s.status]), [["lookup", "failed"], ["missing", "skipped"], ["broken", "succeeded"]]);
    assert.deepEqual(JSON.parse(steps[0]!.output_json!), { failed: true, status: 429 });
    assert.match(steps[2]!.output_json!, /lookup failed with 429/);
    assert.doesNotMatch(JSON.stringify(steps), /secret-in-the-error-body/);
  } finally { await target.close(); }
});

test("case title: a template pointing at a missing field takes the event's own title, never the word undefined", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "ttl", name: "ttl", trigger: { hook: hook.id }, steps: [{ id: "c", type: "case", title: "{{ event.body.title }}", severity: "low" }] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const titles = () => (app.db.prepare("SELECT title FROM cases ORDER BY rowid").all() as { title: string }[]).map((r) => r.title);
  await fire(app, hook.id, { subject: "Disk alert on web-01" });
  await fire(app, hook.id, { title: "   ", subject: "Second subject" });
  await fire(app, hook.id, { title: { nested: 1 } });
  await fire(app, hook.id, { title: 0 });
  const got = titles();
  assert.deepEqual(got.slice(0, 2), ["Disk alert on web-01", "Second subject"]);
  assert.match(got[2]!, /^Event \S+$/);
  assert.equal(got[3], "0", "a real value is kept, falsy or not");
});
