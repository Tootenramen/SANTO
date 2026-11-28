// IDEAS-security #4, sealed capabilities: spec for core as a todo regression. An end-user task link is a capability (whoever
// holds it answers as the end user). While its run is parked, the plaintext token sits in runs.ctx_json (ctx.caps and the ask
// step's output), so a copied database file or backup contains working links. Spec: capability values are sealed with the master
// key in ctx_json (opened only when a step templates them); the notify request still carries the real link.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

const SPEC = "core: seal capability values (task tokens) in runs.ctx_json with the master key";
void SPEC; // fixed by core 2026-10-27; kept as the record of what this test demanded

async function scenario() {
  const app = makeApp();
  const sent: string[] = [];
  const chat = await listen((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { sent.push(b); res.end("{}"); }); });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "wty", name: "was this you", trigger: { hook: hook.id }, steps: [
    { id: "ask", type: "ask", title: "Was this you?", form: { type: "object", properties: { yes: { type: "boolean" } } } },
    { id: "notify", type: "http", method: "POST", url: `${chat.url}/msg`, body: { text: "Please answer: {{ steps.ask.output.url }}" } },
    { id: "w", type: "wait", task: "{{ steps.ask.output.task_id }}" },
  ] }).errors, []);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  const run = app.db.prepare("SELECT status, ctx_json FROM runs").get() as { status: string; ctx_json: string };
  await chat.close();
  return { run, sent };
}

test("sealed capabilities: control - the end user's notification carries a working link and the run waits", async () => {
  const { run, sent } = await scenario();
  assert.equal(run.status, "waiting_timer");
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /\/task\/tsk_[a-f0-9]{16}#t=[A-Za-z0-9_-]{32}/);
});

test("sealed capabilities: a parked run's ctx_json holds no plaintext task token", async () => {
  const { run, sent } = await scenario();
  const token = /#t=([A-Za-z0-9_-]{32})/.exec(sent[0]!)![1]!;
  assert.equal(run.ctx_json.includes(token), false, "a copied database must not contain a working link");
});
