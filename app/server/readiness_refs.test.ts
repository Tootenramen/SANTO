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

test("readiness lists a condition that would misread a yes or no apart from the blanks, and does not block on it", () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ blocked: "false", admin: true })), authReason: "t", source: "t" });
  const wf = (when: string, stepWhen: string) => ({ id: "w", name: "w", trigger: { hook: hook.id, when }, steps: [{ id: "l", type: "log", message: "x", when: stepWhen }] });
  const bad = wf("event.body.blocked == true", "event.body.admin == 'false'");
  assert.equal(app.saveWorkflow(bad, "t", { enabled: false }).ok, true);
  const r = app.workflowReadiness(bad);
  assert.equal(r.ready, true);
  assert.equal("warnings" in r, false, "nothing here comes out blank");
  assert.deepEqual(r.condition_warnings, [
    "event.body.blocked also arrives as text or a number: write bool(event.body.blocked) == true, == false or != true",
    "event.body.admin arrives as a boolean, which never equals quoted text: write bool(event.body.admin) == true, == false or != true",
  ]);
  assert.equal(app.setWorkflowEnabled("w", true, "t").ok, true);
  assert.equal("condition_warnings" in app.workflowReadiness(wf("bool(event.body.blocked) == true", "event.body.admin == false")), false);
});

test("no shipped template carries such a warning", () => {
  const app = makeApp({ packsDir: join(ROOT, "packs"), templatesDir: join(ROOT, "templates") });
  const list = app.templates.list();
  assert.ok(list.length >= 50, `templates loaded: ${list.length}`);
  const warned = list.flatMap((t) => { const r = app.workflowReadiness(t.workflow, t.packs); return [...(r.warnings ?? []), ...(r.condition_warnings ?? [])].map((w) => `${t.id}: ${w}`); });
  assert.deepEqual(warned, []);
});
