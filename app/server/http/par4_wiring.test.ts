// Core wiring of PAR-4 (ai lane modules): the agent's built-in santo.related_events tool runs locally against the event
// store (no egress), and GET /api/runs/:id/steps/:step/report renders the investigation report for an agent step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

test("agent builtin related_events + investigation report route", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "alerts", auth: "none" });
  const h = () => app.ingress.hook(hook.id)!;
  const part = (b: string) => ({ method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(b), authReason: "t", source: "t" });
  app.ingress.store(h(), part('{"src_ip":"203.0.113.77","n":1}'));
  app.ingress.store(h(), part('{"src_ip":"203.0.113.77","n":2}'));
  const saved = app.saveWorkflow({ id: "inv", name: "inv", trigger: { hook: hook.id }, steps: [{ id: "investigate", type: "agent", goal: "Investigate the alert.", tools: [{ builtin: "santo.related_events" }], max_steps: 4 }] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const r = app.ingress.ingest(h(), part('{"alert":"beacon","src_ip":"203.0.113.77"}'));
  await app.engine.idle();
  const run = app.db.prepare("SELECT id, status, error FROM runs WHERE id=?").get(r.runs[0]!) as { id: string; status: string; error: string | null };
  assert.equal(run.status, "succeeded", String(run.error));
  const out = (app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='investigate'").get(run.id) as { output_json: string }).output_json;
  assert.doesNotMatch(out, /not wired|unknown tool/i);
  assert.match(out, /"tool":"santo.related_events"/);
  assert.match(out, /\\"prior_sightings\\":2/, "both earlier sightings found locally, the triggering event excluded");
  const admin = await startAdmin(app, "boot");
  try {
    const rep = await fetch(`${admin.url}/api/runs/${run.id}/steps/investigate/report`, { headers: { authorization: "Bearer boot" } });
    assert.equal(rep.status, 200);
    const body = (await rep.json()) as { headline?: string; markdown?: string };
    assert.equal(typeof body.headline, "string");
    assert.equal(typeof body.markdown, "string");
    assert.equal((await fetch(`${admin.url}/api/runs/${run.id}/steps/nope/report`, { headers: { authorization: "Bearer boot" } })).status, 404);
  } finally { await admin.close(); }
});
