// "Run again from the start" joins the case the failed try opened, so one alert does not become two cases.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

type App = ReturnType<typeof makeApp>;
const STEPS = [{ id: "open", type: "case", title: "bad login", severity: "{{ event.body.sev }}" }, { id: "send", type: "http", url: "https://example.org/x" }];
function setup(steps: unknown[] = STEPS) {
  const state = { fail: true };
  const app = makeApp({ fetcher: (async () => ({ status: state.fail ? 500 : 200, headers: {}, body: Buffer.from("{}"), truncated: false })) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps }).errors, []);
  const ingest = (body: unknown = { sev: "high" }) => app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }).runs[0]!;
  return { app, state, ingest };
}
const cases = (app: App) => app.db.prepare("SELECT id, status FROM cases ORDER BY created_at, rowid").all() as { id: string; status: string }[];
const outOf = (app: App, rid: string, step: string) => JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id=?").get(rid, step) as { output_json: string }).output_json);
async function again(app: App, rid: string) { const r = app.engine.requeue(rid, "alice"); assert.ok(r.ok, r.error ?? "requeue refused"); await app.engine.idle(); return r.run!; }

test("a re-run joins the open case, a second re-run joins it too, and the case says so", async () => {
  const { app, state, ingest } = setup();
  const first = ingest();
  await app.engine.idle();
  const second = await again(app, first);
  state.fail = false;
  const third = await again(app, second);
  assert.equal(cases(app).length, 1);
  const c = app.cases.get(cases(app)[0]!.id);
  assert.deepEqual(c.links.filter((l) => l.kind === "run").map((l) => l.ref).sort(), [first, second, third].sort());
  assert.deepEqual(c.timeline.filter((t) => t.kind === "rerun_joined").map((t) => [t.data.run, t.data.opened_by]), [[second, first], [third, first]]);
  assert.deepEqual(c.timeline.filter((t) => t.kind === "run_failed").map((t) => t.data.run), [first, second], "the new try's failure is said on the same case");
  const out = outOf(app, third, "open");
  assert.deepEqual([out.case_id, out.rejoined, out.correlated], [c.id, true, undefined]);
});

test("a resolved case is not reopened, and another delivery is not a re-run", async () => {
  const { app, ingest } = setup();
  const first = ingest();
  await app.engine.idle();
  ingest();
  await app.engine.idle();
  assert.equal(cases(app).length, 2, "two alerts, two cases");
  app.cases.setStatus(cases(app)[0]!.id, "resolved", "ana", "handled");
  await again(app, first);
  assert.deepEqual(cases(app).map((c) => c.status), ["resolved", "open", "open"], "neither the resolved case nor the other alert's is used");
});

test("two case steps with one title keep two cases across a re-run", async () => {
  const { app, ingest } = setup([{ id: "a", type: "case", title: "same", severity: "low" }, { id: "b", type: "case", title: "same", severity: "low" }, STEPS[1]]);
  const first = ingest();
  await app.engine.idle();
  const second = await again(app, first);
  assert.equal(cases(app).length, 2);
  assert.deepEqual([outOf(app, second, "a").case_id, outOf(app, second, "b").case_id], [outOf(app, first, "a").case_id, outOf(app, first, "b").case_id]);
});

test("a re-run whose case step has a correlation key joins and keeps the key for later alerts", async () => {
  const { app, ingest } = setup([{ id: "open", type: "case", title: "bad login", severity: "{{ event.body.sev }}", correlate: { key: "{{ event.body.user }}" } }, STEPS[1]]);
  const first = ingest({ sev: "low", user: "u1" });
  await app.engine.idle();
  await again(app, first);
  const later = ingest({ sev: "high", user: "u1" });
  await app.engine.idle();
  assert.equal(cases(app).length, 1);
  assert.equal(outOf(app, later, "open").correlated, true);
});

// The run showed the event: it joined a case. It must not also get SANTO's own "opened nothing" case, wherever the step sits.
const ENCODED = { title: "Office spawned a shell", process: { parent: "winword.exe", name: "powershell.exe", command_line: "powershell.exe -nop -w hidden -enc SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoAZQBjAHQA" } };
test("a case joined from inside a parallel step counts as shown", async () => {
  const app = makeApp({ ai: { name: "quiet", async complete() { return { text: JSON.stringify({ verdict: "benign" }), model: "m", provider: "quiet" }; } } });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [
    { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}", expect_keys: ["verdict"] },
    { id: "both", type: "parallel", branches: [{ id: "open", type: "case", title: "shell", severity: "high", correlate: { key: "{{ event.body.title }}" } }, { id: "note", type: "log", message: "x" }] },
  ] }).errors, []);
  for (let i = 0; i < 3; i++) {
    app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ...ENCODED, n: i })), authReason: "t", source: "t" });
    await app.engine.idle();
  }
  assert.deepEqual(app.db.prepare("SELECT title FROM cases ORDER BY created_at, rowid").all().map((c) => c.title), ["shell"]);
});
