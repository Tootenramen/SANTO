// Separation of duties (SEC-1 wiring): with `separation_of_duties: true`, the person who triggered a run (replay/requeue)
// or last edited the workflow cannot approve it. Without the flag, anyone may.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

test("separation of duties: author and triggerer cannot approve; a third person can; refusals audited", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", separation_of_duties: true, trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }] }, "carol").ok, true);
  const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).event_id;
  const replayed = app.engine.onEvent(app.ingress.scopeOf(ev)!, "dave")[0]!;
  await app.engine.idle();
  const apr = (rid: string) => (app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(rid) as { id: string }).id;
  assert.match(app.engine.decide(apr(replayed), "approved", "carol").error!, /you last edited this workflow/);
  assert.match(app.engine.decide(apr(replayed), "approved", "dave").error!, /you triggered this run/);
  assert.equal(app.engine.decide(apr(replayed), "approved", "erin").ok, true);
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='approval.refused'").get() as { n: number }).n, 2);

  assert.equal(app.saveWorkflow({ id: "open", name: "o", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }] }, "carol").ok, true);
  const r2 = app.engine.onEvent(app.ingress.scopeOf(ev)!, "carol").find((r) => (app.db.prepare("SELECT workflow_id FROM runs WHERE id=?").get(r) as { workflow_id: string }).workflow_id === "open")!;
  await app.engine.idle();
  assert.equal(app.engine.decide(apr(r2), "approved", "carol").ok, true, "without the flag the author may approve");
  assert.equal(app.saveWorkflow({ id: "bad", name: "b", separation_of_duties: "yes", trigger: { hook: "*" }, steps: [{ id: "l", type: "log", message: "x" }] }).ok, false);
});
