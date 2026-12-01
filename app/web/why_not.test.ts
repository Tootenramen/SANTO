// "Why did a workflow not start for this event?" Which workflows are offered, and what is said of the server's answer.
// The answers come from the real ingest, engine and admin API.
//   node --disable-warning=ExperimentalWarning --test web/why_not.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, startAdmin } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "40_events.js"), "utf8").replace(/\r\n/g, "\n");
const a = src.indexOf('// "Why did it not start?"'), b = src.indexOf("function whyNotStarted", a);
type Wf = { id: string; workflow: { trigger: { hook: string } } };
const ui = vm.runInNewContext(`${src.slice(a, b)};({ notStarted, whyHeadline })`, {}) as {
  notStarted(e: unknown, w: unknown[]): { here: Wf[]; elsewhere: Wf[] };
  whyHeadline(w: { headline: string }): string;
};

test("workflows with a run on the event are left out; this hook's and every-hook ones come first", () => {
  assert.ok(a >= 0 && b > a, "notStarted");
  const wf = (id: string, hook: string) => ({ id, workflow: { trigger: { hook } } });
  const r = ui.notStarted({ hook: "h1", runs: [{ workflow_id: "ran" }] }, [wf("ran", "h1"), wf("mine", "h1"), wf("any", "*"), wf("other", "h2")]);
  assert.equal(r.here.map((w) => w.id).join(), "mine,any");
  assert.equal(r.elsewhere.map((w) => w.id).join(), "other");
});

test("a hook is called by its name in the server's sentences, and an unknown id stays", () => {
  const from = src.indexOf("const namedHooks"), to = src.indexOf("function whyNotStarted", from);
  assert.ok(from >= 0 && to > from, "namedHooks");
  const named = vm.runInNewContext(`${src.slice(from, to)};namedHooks`, { hookName: (id: string) => (id === "hk_ab12" ? "Cloud audit" : id) }) as (t: string) => string;
  assert.equal(named("the event came from hook hk_ab12, the workflow listens to hk_cd34."), 'the event came from hook "Cloud audit", the workflow listens to hk_cd34.');
});

test("the server's answers for a real event, and a Started with no run is not repeated", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "tok");
  try {
    const hook = app.createHook({ name: "edr", auth: "none" }).id;
    const log = [{ id: "say", type: "log", message: "x" }];
    assert.deepEqual(app.saveWorkflow({ id: "high", name: "High only", trigger: { hook, when: "event.body.severity == 'high'" }, steps: log as never }).errors, []);
    const id = app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"severity":"low"}'), authReason: "t", source: "t" }).event_id;
    await app.engine.idle();
    const get = async (p: string) => (await fetch(admin.url + p, { headers: { authorization: "Bearer tok" } })).json() as Promise<any>;
    const event = await get(`/api/events/${id}`);
    const listed = await get("/api/workflows");
    assert.deepEqual([...ui.notStarted(event, listed).here.map((w) => w.id)], ["high"], "the console's own shapes: the event's hook and the list's trigger");
    const ask = () => get(`/api/events/${id}/explain?workflow=high`);
    assert.match(ui.whyHeadline(await ask()), /^Not started: trigger\.when was false \(event\.body\.severity = /);
    // installed or changed after the event arrived: the server now says "Started", and no run exists
    assert.deepEqual(app.saveWorkflow({ id: "high", name: "High only", trigger: { hook, when: "event.body.severity == 'low'" }, steps: log as never }).errors, []);
    const now = await ask();
    assert.match(now.headline, /^Started: /);
    assert.equal(ui.whyHeadline(now), "As the workflow is now, its trigger fits this event, yet the event has no run of it.");
    assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM runs").get() as { n: number }).n, 0, "asking ran nothing");
  } finally { await admin.close(); }
});
