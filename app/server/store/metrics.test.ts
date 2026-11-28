// PAR-7 proof: MTTD/MTTR/MTTA medians, per-workflow success and duration, time saved from declared minutes_saved, AI cost,
// window filtering, and a CSV export that neutralizes spreadsheet formulas.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin } from "../../tests/helpers.ts";
import { computeMetrics, metricsCsv } from "./metrics.ts";

test("metrics: medians, per-workflow success, time saved, AI cost; CSV export over HTTP", async () => {
  const clock = { t: 1_800_000_000_000 };
  const app = makeApp({ now: () => clock.t });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "triage", name: "=HYPERLINK(\"x\")", minutes_saved: 15, trigger: { hook: hook.id }, steps: [
    { id: "k", type: "case", title: "alert", when: "event.body.case == true" },
    { id: "boom", type: "http", method: "GET", url: "http://127.0.0.1:1/nope", when: "event.body.fail == true" }] }).ok, true);
  const fire = async (body: unknown) => { app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }); await app.engine.idle(); };
  await fire({ case: true });
  await fire({});
  await fire({ fail: true });
  // Case lifecycle with known gaps: opened 2 min after its event (fake), resolved 30 min later.
  const c = app.db.prepare("SELECT id, event_id FROM cases").get() as { id: string; event_id: string };
  app.db.prepare("UPDATE cases SET created_at = (SELECT received_at FROM events WHERE id=?) + 120000 WHERE id=?").run(c.event_id, c.id); // events are immutable
  clock.t += 32 * 60_000;
  app.cases.setStatus(c.id, "resolved", "ana", "fp");
  app.db.prepare("INSERT INTO run_costs(run_id,provider,model,ok,ms,input_tokens,output_tokens,cost_usd,estimated,at) VALUES(NULL,'p','m',1,10,1000,100,0.0045,0,?)").run(clock.t);
  const m = computeMetrics(app.db, clock.t - 86_400_000, clock.t + 1);
  assert.equal(m.events, 3);
  assert.equal(m.runs, 3);
  assert.equal(m.mttd_ms, 120_000);
  assert.equal(m.mttr_ms, 30 * 60_000);
  assert.deepEqual(m.cases, { opened: 1, resolved: 1, sla_breached: 0 });
  const w = m.workflows[0]!;
  assert.deepEqual({ runs: w.runs, ok: w.succeeded, bad: w.failed, rate: w.success_rate, saved: w.minutes_saved }, { runs: 3, ok: 2, bad: 1, rate: 0.667, saved: 30 });
  assert.deepEqual(m.automation, { minutes_saved: 30, hours_saved: 0.5, estimate: true });
  assert.deepEqual(m.ai, { calls: 1, input_tokens: 1000, output_tokens: 100, cost_usd: 0.0045, failures: 0 });
  assert.equal(computeMetrics(app.db, clock.t + 10, clock.t + 20).runs, 0, "window filters");
  const csv = metricsCsv(m);
  assert.match(csv, /^workflow_id,name,runs,/);
  assert.match(csv, /triage,"'=HYPERLINK\(""x""\)",3,2,1,0,0,0.667,/, "formula neutralized and quoted");
  const admin = await startAdmin(app, "boot");
  try {
    const r = await fetch(`${admin.url}/api/metrics?days=7&format=csv&until=${clock.t + 1}`, { headers: { authorization: "Bearer boot" } });
    assert.equal(r.headers.get("content-type"), "text/csv; charset=utf-8");
    assert.equal(await r.text(), csv);
    const j = (await (await fetch(`${admin.url}/api/metrics?until=${clock.t + 1}`, { headers: { authorization: "Bearer boot" } })).json()) as { runs: number };
    assert.equal(j.runs, 3);
    assert.equal((await fetch(`${admin.url}/api/metrics?since=5&until=1`, { headers: { authorization: "Bearer boot" } })).status, 422);
  } finally { await admin.close(); }
});
