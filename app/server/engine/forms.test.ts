// PAR-6 human-task forms: an approval step may carry a closed schema; the approver's answers are validated before the run
// resumes, land in steps.<id>.output.input (untainted: a human typed them), and the inbox shows the form.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin, listen } from "../../tests/helpers.ts";

test("approval forms: typed fields validated, answers flow downstream untainted, inbox lists the form", async () => {
  const sent: unknown[] = [];
  const target = await listen(async (req, res) => { let b = ""; for await (const c of req) b += c; sent.push(JSON.parse(b)); res.end("{}"); });
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const form = { type: "object", required: ["ticket", "hours"], properties: { ticket: { type: "string", minLength: 5, maxLength: 12 }, hours: { type: "integer", minimum: 1, maximum: 72 }, notify: { type: "boolean" } } };
    assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "Grant temporary admin to {{ event.body.user }}?", form },
      { id: "grant", type: "http", method: "POST", url: `${target.url}/grant`, body: { user: "{{ event.body.user }}", ticket: "{{ steps.ask.output.input.ticket }}", hours: "{{ steps.ask.output.input.hours }}" } },
    ] }).ok, true);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"user":"dana"}'), authReason: "t", source: "t" });
    await app.engine.idle();
    const inbox = await call("GET", "/api/approvals");
    assert.equal(inbox.body.length, 1);
    assert.deepEqual(inbox.body[0].form, form);
    const id = inbox.body[0].id;
    const bad = await call("POST", `/api/approvals/${id}`, { decision: "approved", input: { ticket: "no", hours: 500 } });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.error, "form_invalid");
    assert.equal(bad.body.errors.length, 2);
    assert.equal((await call("POST", `/api/approvals/${id}`, { decision: "approved" })).status, 422, "required fields");
    assert.equal((await call("POST", `/api/approvals/${id}`, { decision: "approved", input: { ticket: "CHG-1", hours: 4, extra: 1 } })).status, 422, "closed schema: unknown fields refused");
    assert.equal((await call("GET", "/api/approvals")).body.length, 1, "still pending after invalid answers");
    const ok = await call("POST", `/api/approvals/${id}`, { decision: "approved", input: { ticket: "CHG-42", hours: 4 } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    await app.engine.idle();
    assert.deepEqual(sent, [{ user: "dana", ticket: "CHG-42", hours: 4 }]);
    const run = app.db.prepare("SELECT status FROM runs").get() as { status: string };
    assert.equal(run.status, "succeeded");
    // Rejecting needs no form answers.
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"user":"eve"}'), authReason: "t", source: "t" });
    await app.engine.idle();
    const second = (await call("GET", "/api/approvals")).body[0].id;
    assert.equal((await call("POST", `/api/approvals/${second}`, { decision: "rejected" })).status, 200);
    assert.equal(sent.length, 1);
  } finally { await admin.close(); await target.close(); }
});

test("approval forms: a form that is not a closed object schema is refused at save", () => {
  const app = makeApp();
  const r = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: "*" }, steps: [{ id: "a", type: "approval", message: "m", form: { type: "string" } }] });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /form must be an object schema/);
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: "*" }, steps: [{ id: "a", type: "approval", message: "m", form: { type: "object", properties: { x: { type: "nonsense" } } } }] }).ok, false);
});

test("approval parking is atomic: if parking the run fails, no orphan approval is left in the inbox", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "ok?" }] }).ok, true);
  const real = app.audit.append.bind(app.audit);
  app.audit.append = ((actor: string, action: string, data: unknown) => { if (action === "run.waiting_approval") throw new Error("disk full"); return real(actor, action, data); }) as typeof app.audit.append;
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  app.audit.append = real;
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM approvals").get() as { n: number }).n, 0, "the approval row rolled back with the parking transaction");
  assert.notEqual((app.db.prepare("SELECT status FROM runs").get() as { status: string }).status, "waiting_approval");
  assert.equal(app.audit.verify().ok, true);
});

test("approval timeout: an unanswered approval is rejected (never approved) at its deadline by the heartbeat", async () => {
  const clock = { t: 1_800_000_000_000 };
  const app = makeApp({ now: () => clock.t });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "ok?", timeout_s: 3600 }, { id: "act", type: "log", message: "acted" }] }).ok, true);
  assert.equal(app.saveWorkflow({ id: "bad", name: "b", trigger: { hook: "nope" }, steps: [{ id: "a", type: "approval", message: "m", timeout_s: 5 }] }).ok, false);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  clock.t += 3599_000; app.tick(); await app.engine.idle();
  assert.equal((app.db.prepare("SELECT status FROM approvals").get() as { status: string }).status, "pending");
  clock.t += 2_000; app.tick(); await app.engine.idle();
  const a = app.db.prepare("SELECT status, decided_by FROM approvals").get() as { status: string; decided_by: string };
  assert.deepEqual({ ...a }, { status: "rejected", decided_by: "system-timeout" });
  assert.equal((app.db.prepare("SELECT status FROM runs").get() as { status: string }).status, "rejected");
  assert.equal(app.db.prepare("SELECT 1 FROM run_steps WHERE step_id='act'").get(), undefined, "the guarded step never ran");
  assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='approval.expired'").get());
});
