// "If you approve" must name the case the way the engine will open it, not show the template; what depends on something
// later is left out (decided later), and what comes from AI output is marked.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

type Cases = { step: string; title: string; severity: string; ai_derived: boolean }[];

test("approval preview: following case steps are resolved, AI-marked, and absent when decided later", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}" },
    { id: "ok", type: "approval", message: "open?" },
    { id: "plain", type: "case", title: "Alert on {{ event.body.host }}", severity: " HIGH " },
    { id: "fromai", type: "case", title: "AI says {{ steps.triage.output.text }}", severity: "low" },
    { id: "viaset", type: "set", vars: { note: "{{ steps.triage.output.text }}" } },
    { id: "indirect", type: "case", title: "{{ vars.note }}", severity: "low" },
    { id: "skipped", type: "case", title: "never", when: "event.body.host == 'other'" },
    { id: "again", type: "approval", message: "more?" },
    { id: "later", type: "case", title: "after the next question" },
  ] });
  assert.deepEqual(saved.errors, []);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ host: "web-01" })), authReason: "t", source: "t" });
  await app.engine.idle();
  const p = JSON.parse((app.db.prepare("SELECT preview_json AS p FROM approvals").get() as { p: string }).p) as { cases: Cases; complete: boolean; stopped_at: string };
  assert.deepEqual(p.cases.map((c) => [c.step, c.severity, c.ai_derived]), [["plain", "high", false], ["fromai", "low", true], ["indirect", "low", true]]);
  assert.equal(p.cases[0]!.title, "Alert on web-01");
  assert.deepEqual([p.complete, p.stopped_at], [false, "again"]);
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM cases").get() as { n: number }).n, 0, "a preview opens nothing");
});
