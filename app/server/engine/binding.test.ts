// Approval binding, what the approver sees: each covered request with its method, masked url and the NAMES of the secrets it
// will use (never their values); the step record carries the names too. (Security's approval_binding.test.ts covers rebinding.)
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

test("approval preview lists covered requests with secret names, never values; a form-dependent request is not previewed", async () => {
  const target = await listen((_req, res) => res.end("{}"));
  const app = makeApp();
  try {
    app.secrets.set("EDR_TOKEN", "tok-very-secret-123456");
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "isolate?", form: { type: "object", properties: { why: { type: "string" } } } },
      { id: "iso", type: "http", method: "POST", url: `${target.url}/isolate/{{ event.body.host }}`, headers: { authorization: "Bearer {{ secrets.EDR_TOKEN }}" } },
      { id: "note", type: "http", method: "POST", url: `${target.url}/note`, body: { why: "{{ steps.ask.output.input.why }}" } },
    ] }).ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"host":"web-01"}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const a = app.db.prepare("SELECT preview_json FROM approvals WHERE run_id=?").get(run) as { preview_json: string };
    const pv = JSON.parse(a.preview_json) as { items: { step: string; method: string; url: string; secrets?: string[] }[]; complete: boolean; stopped_at?: string };
    assert.deepEqual(pv.items.map((i) => [i.step, i.method, i.secrets]), [["iso", "POST", ["EDR_TOKEN"]]]);
    assert.match(pv.items[0]!.url, /\/isolate\/web-01$/);
    assert.deepEqual({ complete: pv.complete, stopped_at: pv.stopped_at }, { complete: false, stopped_at: "note" }, "reads the form answers: cannot be previewed");
    assert.doesNotMatch(a.preview_json, /tok-very-secret/);
    const apr = (app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(run) as { id: string }).id;
    assert.equal(app.engine.decide(apr, "approved", "bob", "", { why: "confirmed" }).ok, true);
    await app.engine.idle();
    const rec = (app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='iso'").get(run) as { input_json: string }).input_json;
    assert.deepEqual(JSON.parse(rec).secrets, ["EDR_TOKEN"]);
    assert.doesNotMatch(rec, /tok-very-secret/);
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "succeeded");
  } finally { await target.close(); }
});

test("waiting inbox: approvals (with covered-request count), end-user tasks (no token) and timers, oldest first", async () => {
  let now = 1_800_000_000_000;
  const app = makeApp({ now: () => now });
  const hook = app.createHook({ name: "h", auth: "none" });
  const fire = async (wf: string) => { const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(`{"wf":"${wf}"}`), authReason: "t", source: "t" }).runs; now += 1000; await app.engine.idle(); return r; };
  assert.equal(app.saveWorkflow({ id: "a", name: "a", trigger: { hook: hook.id, when: 'event.body.wf == "a"' }, steps: [{ id: "ok", type: "approval", message: "go?" }, { id: "h", type: "http", method: "POST", url: "https://example.com/x" }] }).ok, true);
  assert.equal(app.saveWorkflow({ id: "t", name: "t", trigger: { hook: hook.id, when: 'event.body.wf == "t"' }, steps: [{ id: "ask", type: "ask", title: "Q", form: { type: "object" } }, { id: "w", type: "wait", task: "{{ steps.ask.output.task_id }}" }] }).ok, true);
  assert.equal(app.saveWorkflow({ id: "z", name: "z", trigger: { hook: hook.id, when: 'event.body.wf == "z"' }, steps: [{ id: "nap", type: "wait", seconds: 60 }] }).ok, true);
  await fire("a"); await fire("t"); await fire("z");
  const w = app.engine.waiting();
  assert.deepEqual(w.map((x) => [x.workflow_id, x.step, x.waiting_on]), [["a", "ok", "approval"], ["t", "w", "task"], ["z", "nap", "timer"]]);
  assert.equal(w[0]!.approval!.covers, 1);
  assert.equal(w[1]!.task!.status, "pending");
  assert.equal(w[2]!.wake_at, 1_800_000_003_000 + 60_000); // each fire advances the clock before the run starts
  assert.doesNotMatch(JSON.stringify(w), /#t=|caps|token/);
});

test("binding covers foreach items: a list that changed after approval sends NOTHING until re-approved, then each item once", async () => {
  const sent: string[] = [];
  const edr = await listen((req, res) => { sent.push(String(req.url)); res.end("{}"); });
  const app = makeApp();
  try {
    app.tables.create("scope", "hosts to contain", "alice");
    app.tables.upsert("scope", "inc-1", { hosts: ["h1", "h2"] }, { tainted: false, by: "alice" });
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ok", type: "approval", message: "contain inc-1?" },
      { id: "lk", type: "lookup", table: "scope", key: "inc-1" },
      { id: "each", type: "foreach", items: "{{ steps.lk.output.value.hosts }}", do: { type: "http", method: "POST", url: `${edr.url}/isolate/{{ item }}` } },
    ] }).ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const first = app.db.prepare("SELECT id, preview_json FROM approvals WHERE status='pending'").get() as { id: string; preview_json: string };
    assert.deepEqual((JSON.parse(first.preview_json) as { items: { step: string }[] }).items.map((i) => i.step), ["each#0", "each#1"], "the approver sees every item");
    app.tables.upsert("scope", "inc-1", { hosts: ["h1", "h2", "dc-01"] }, { tainted: false, by: "cmdb" }); // grew while waiting
    assert.equal(app.engine.decide(first.id, "approved", "bob").ok, true);
    await app.engine.idle();
    assert.deepEqual(sent, [], "not even the unchanged items go out: the loop is re-approved as a whole");
    const second = app.db.prepare("SELECT id, kind, preview_json FROM approvals WHERE status='pending'").get() as { id: string; kind: string; preview_json: string };
    assert.equal(second.kind, "rebind");
    assert.match(second.preview_json, /isolate\/dc-01/);
    assert.equal(app.engine.decide(second.id, "approved", "bob").ok, true);
    await app.engine.idle();
    assert.deepEqual(sent.sort(), ["/isolate/dc-01", "/isolate/h1", "/isolate/h2"]);
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "succeeded");
  } finally { await edr.close(); }
});

test("a re-approval of a timed approval is timed too: it is rejected at its own deadline and nothing is sent", async () => {
  const sent: string[] = [];
  const edr = await listen((req, res) => { sent.push(String(req.url)); res.end("{}"); });
  let now = 1_800_000_000_000;
  const app = makeApp({ now: () => now });
  try {
    app.tables.create("scope", "host to contain", "alice");
    app.tables.upsert("scope", "inc-1", { host: "h1" }, { tainted: false, by: "alice" });
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ok", type: "approval", message: "contain?", timeout_s: 60 },
      { id: "lk", type: "lookup", table: "scope", key: "inc-1" },
      { id: "iso", type: "http", method: "POST", url: `${edr.url}/isolate/{{ steps.lk.output.value.host }}` },
    ] }).ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const first = app.db.prepare("SELECT id FROM approvals WHERE status='pending'").get() as { id: string };
    app.tables.upsert("scope", "inc-1", { host: "dc-01" }, { tainted: false, by: "cmdb" });
    now += 50_000;
    assert.equal(app.engine.decide(first.id, "approved", "bob").ok, true);
    await app.engine.idle();
    const second = app.db.prepare("SELECT id, kind, expires_at FROM approvals WHERE status='pending'").get() as { id: string; kind: string; expires_at: number | null };
    assert.deepEqual([second.kind, second.expires_at], ["rebind", now + 60_000]);
    now += 59_999; app.tick(); await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM approvals WHERE id=?").get(second.id) as { status: string }).status, "pending");
    now += 1; app.tick(); await app.engine.idle();
    assert.deepEqual({ ...app.db.prepare("SELECT status, decided_by FROM approvals WHERE id=?").get(second.id) as object }, { status: "rejected", decided_by: "system-timeout" });
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "rejected");
    assert.deepEqual(sent, []);
  } finally { await edr.close(); }
});
