// halt() is for an app that must no longer act (a removed tenant). It has to reach inside a step too: a loop has many
// items left to send and a retried call has attempts left, and neither may be written down as done or as failed.
import test from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import { makeApp, listen } from "../../tests/helpers.ts";

const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok()); };

const CASES: [string, object, number][] = [
  ["a loop that carries on past failed items", { id: "act", type: "foreach", items: "{{ event.body.hosts }}", continue_on_error: true, do: { id: "one", type: "http", method: "GET", url: "BASE/{{ item }}", continue_on_error: true } }, 200],
  ["a call with attempts left", { id: "act", type: "http", method: "GET", url: "BASE/a", retry: { max_attempts: 4, on: ["5xx"] }, continue_on_error: true }, 503],
];

for (const [name, step, status] of CASES) {
  test(`halt() inside ${name}: nothing more is sent and the step is left as it was under way`, async () => {
    const seen: string[] = [], held: http.ServerResponse[] = [];
    const mock = await listen((req, res) => { seen.push(req.url!); held.push(res); });
    const app = makeApp({ sleep: async () => {} });
    try {
      const hook = app.createHook({ name: "h", auth: "none" });
      const s = JSON.parse(JSON.stringify(step).replaceAll("BASE", mock.url)) as object;
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [s, { id: "after", type: "log", message: "went on" }] }).errors, []);
      const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ hosts: ["a", "b", "c", "d", "e"] })), authReason: "t", source: "t" }).runs[0]!;
      await until(() => held.length === 1);
      app.engine.halt();
      const res = held.shift()!;
      res.writeHead(status); res.end("{}");
      await app.engine.idle();
      assert.deepEqual(seen, ["/a"]);
      assert.deepEqual(Object.values(app.db.prepare("SELECT status, cursor, error FROM runs WHERE id=?").get(rid) as object), ["running", 0, null]);
      assert.deepEqual(app.db.prepare("SELECT step_id, status FROM run_steps WHERE run_id=?").all(rid).map((r) => Object.values(r as object)), [["act", "running"]]);
    } finally { await mock.close(); }
  });
}

// A model call is a send too: the event goes to the provider with it.
const MODEL_CASES: [string, object][] = [
  ["a loop of ai items that carries on past failed ones", { id: "act", type: "foreach", items: "{{ event.body.hosts }}", continue_on_error: true, do: { id: "one", type: "ai", instruction: "look at {{ item }}", continue_on_error: true } }],
  ["an ai step that asks again for output that fits its schema", { id: "act", type: "ai", instruction: "triage", output_schema: { type: "object", required: ["verdict"], properties: { verdict: { type: "string" } } }, continue_on_error: true }],
];

for (const [name, step] of MODEL_CASES) {
  test(`halt() inside ${name}: the model is not called again and the step is left as it was under way`, async () => {
    let calls = 0;
    const held: (() => void)[] = [];
    const ai = { name: "held", complete: () => new Promise<{ text: string; model: string; provider: string }>((done) => { calls++; held.push(() => done({ text: "not json", model: "m", provider: "held" })); }) };
    const app = makeApp({ ai, sleep: async () => {} });
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [step, { id: "after", type: "log", message: "went on" }] }).errors, []);
    const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ hosts: ["a", "b", "c"] })), authReason: "t", source: "t" }).runs[0]!;
    await until(() => held.length === 1);
    app.engine.halt();
    held.shift()!();
    await app.engine.idle();
    assert.equal(calls, 1);
    assert.deepEqual(Object.values(app.db.prepare("SELECT status, cursor, error FROM runs WHERE id=?").get(rid) as object), ["running", 0, null]);
    assert.ok(app.db.prepare("SELECT status FROM run_steps WHERE run_id=?").all(rid).every((r) => (r as { status: string }).status === "running"));
  });
}

// The router would send the same prompt to its next route: it asks the request first.
test("halt() while a model call is out: the request the provider holds says to send nothing more", async () => {
  let stopped: (() => boolean) | undefined, release!: () => void;
  const ai = { name: "held", complete: (req: { stopped?: () => boolean }) => new Promise<{ text: string; model: string; provider: string }>((_done, fail) => { stopped = req.stopped; release = () => fail(new Error("provider failed")); }) };
  const app = makeApp({ ai, sleep: async () => {} });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "act", type: "ai", instruction: "triage" }] }).errors, []);
  const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await until(() => stopped !== undefined);
  assert.equal(stopped!(), false);
  app.engine.halt();
  assert.equal(stopped!(), true);
  release();
  await app.engine.idle();
  assert.deepEqual(Object.values(app.db.prepare("SELECT status, cursor, error FROM runs WHERE id=?").get(rid) as object), ["running", 0, null]);
});
