// A halted app (its tenant was removed) does not go on to a run's next step, also one that sends nothing: no case is
// opened and the run is not recorded as finished. The check on every send cannot see this, so it needs its own test.
//   node --disable-warning=ExperimentalWarning --test tests/qa_halt_between.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.ts";

test("after halt() no later step of a run under way happens, also one that only writes here", async () => {
  let app: ReturnType<typeof makeApp> | undefined;
  let sends = 0;
  app = makeApp({ fetcher: async () => {
    sends++;
    app!.engine.halt(); // the tenant is removed while the first step's call is out
    return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false };
  } } as never);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "call", type: "http", method: "POST", url: "https://edr.example.com/x", body: { a: 1 } },
      { id: "kase", type: "case", title: "opened after the halt", severity: "low" },
    ] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    assert.equal(sends, 1);
    assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n, 0, "no case after the halt");
    assert.equal(app.db.prepare("SELECT 1 FROM run_steps WHERE run_id=? AND step_id='kase'").get(run), undefined);
    assert.notEqual((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "succeeded");
  } finally { app.db.close(); }
});

// halt.test.ts holds each model call until the test lets it go, so with the halt check broken a second call waits for
// ever and the run of that mutant takes 20 minutes to time out. This provider answers at once: it fails fast instead.
test("after halt() a model is not asked again, also when the first reply has to be repaired", async () => {
  let app: ReturnType<typeof makeApp> | undefined;
  let calls = 0;
  app = makeApp({ sleep: async () => {}, ai: { name: "quick", complete: async () => { if (++calls === 1) app!.engine.halt(); return { text: "not json", model: "m", provider: "quick" }; } } } as never);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "act", type: "ai", instruction: "triage", output_schema: { type: "object", required: ["verdict"], properties: { verdict: { type: "string" } } } },
    ] }).errors, []);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
    await app.engine.idle();
    assert.equal(calls, 1);
  } finally { app.db.close(); }
});
