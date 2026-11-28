// A workflow can be valid and still show its approver a blank. Readiness names such references without blocking.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";

const ROOT = join(import.meta.dirname, "..");

test("readiness warns about references that read as nothing, and still lets the workflow be enabled", () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ host: "a" })), authReason: "t", source: "t" });
  const wf = (steps: object[]) => ({ id: "w", name: "w", trigger: { hook: hook.id }, steps });
  const ai = { id: "triage", type: "ai", instruction: "triage", expect_keys: ["severity"] };
  const blank = wf([ai, { id: "ok", type: "approval", message: "AI says {{ steps.triage.json.summary }} on {{ event.body.hots }}" }]);
  assert.equal(app.saveWorkflow(blank, "t", { enabled: false }).ok, true);
  const r = app.workflowReadiness(blank);
  assert.equal(r.ready, true);
  assert.equal(r.warnings?.length, 2, JSON.stringify(r.warnings));
  assert.match(r.warnings!.join("\n"), /steps\.triage\.json does not exist/);
  assert.match(r.warnings!.join("\n"), /event\.body\.hots is not a field this source has sent/);
  assert.equal(app.setWorkflowEnabled("w", true, "t").ok, true);

  const clean = app.workflowReadiness(wf([ai, { id: "ok", type: "approval", message: "{{ steps.triage.output.json.severity }} on {{ event.body.host }}" }]));
  assert.equal("warnings" in clean, false);
});

test("no shipped template carries such a warning", () => {
  const app = makeApp({ packsDir: join(ROOT, "packs"), templatesDir: join(ROOT, "templates") });
  const list = app.templates.list();
  assert.ok(list.length >= 50, `templates loaded: ${list.length}`);
  const warned = list.flatMap((t) => (app.workflowReadiness(t.workflow, t.packs).warnings ?? []).map((w) => `${t.id}: ${w}`));
  assert.deepEqual(warned, []);
});
