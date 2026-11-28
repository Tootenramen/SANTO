// An approval decision is one transaction: if anything fails mid-way (here: the audit append), the approval stays pending and
// the run stays waiting, so the decision can simply be made again. Before, a crash could leave "approved" + a run waiting forever.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

test("decide(): a failure inside the decision rolls everything back; a retry resumes the run exactly once", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "ok", type: "approval", message: "go?" },
    { id: "after", type: "set", vars: { done: true } },
  ] }).ok, true);
  const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  const runId = r.runs[0]!;
  const apr = (app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(runId) as { id: string }).id;
  const append = app.audit.append.bind(app.audit);
  app.audit.append = ((actor: string, action: string, data: unknown) => { if (action === "approval.approved") throw new Error("disk full"); return append(actor, action, data); }) as typeof app.audit.append;
  assert.throws(() => app.engine.decide(apr, "approved", "alice"), /disk full/);
  app.audit.append = append;
  const state = () => ({ ...(app.db.prepare("SELECT a.status ap, r.status run FROM approvals a JOIN runs r ON r.id=a.run_id WHERE a.id=?").get(apr) as object) });
  assert.deepEqual(state(), { ap: "pending", run: "waiting_approval" }, "nothing half-written");
  assert.deepEqual(app.engine.decide(apr, "approved", "alice"), { ok: true });
  assert.equal(app.engine.decide(apr, "approved", "bob").ok, false, "a second decision is refused");
  await app.engine.idle();
  assert.deepEqual(state(), { ap: "approved", run: "succeeded" });
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='approval.approved'").get() as { n: number }).n, 1);
  assert.equal(app.audit.verify().ok, true);
});
