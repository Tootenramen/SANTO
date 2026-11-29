// A schedule tick is left out of the briefing when nothing came of it. A run that asked a person and got no answer in time
// is not nothing: the request was refused by the clock, and nobody saw it.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.ts";
import { watchBriefing } from "../server/briefing.ts";

async function asked() {
  let now = Date.parse("2026-11-29T12:00:00Z");
  const app = makeApp({ now: () => now });
  assert.deepEqual(app.saveWorkflow({ id: "nightly", name: "nightly", trigger: { hook: "schedule" }, steps: [{ id: "ask", type: "approval", message: "disable the stale account?", timeout_s: 60 }] }).errors, []);
  const body = Buffer.from(JSON.stringify({ schedule: "0 * * * *", fire_at: now, fired_at: now, missed: 0 }));
  const tick = app.ingress.store({ id: "schedule", name: "schedule", auth: "none", secret_sealed: null, enabled: 1, rate_per_min: 1, max_body: 4096, idempotency_path: null, shape_json: "{}" },
    { method: "SCHEDULE", contentType: "application/json", query: {}, headers: { "idempotency-key": "nightly@1" }, body, authReason: "schedule", source: "schedule" }).event_id;
  assert.equal(app.engine.onEvent(app.ingress.scopeOf(tick)!).length, 1);
  await app.engine.idle();
  const brief = () => watchBriefing(app.db, (id) => app.ingress.scopeOf(id), { now: now + 1000 });
  const status = () => (app.db.prepare("SELECT status FROM runs").all() as { status: string }[]).map((r) => r.status);
  return { app, tick, brief, status, pass: async (ms: number) => { now += ms; app.engine.tick(); await app.engine.idle(); } };
}

test("a schedule tick whose approval is waiting is listed", async () => {
  const { tick, brief, status } = await asked();
  assert.deepEqual(status(), ["waiting_approval"]);
  assert.deepEqual(brief().needs_you.map((i) => i.event_id), [tick]);
});

test("a schedule tick a person refused is settled", async () => {
  const { app, brief } = await asked();
  const a = app.db.prepare("SELECT id FROM approvals").get() as { id: string };
  assert.equal(app.engine.decide(a.id, "rejected", "alice").ok, true);
  await app.engine.idle();
  assert.deepEqual([brief().needs_you.length, brief().quiet_ticks], [0, 1]);
});

test("a schedule tick whose approval ran out with no answer is not 'nothing for a person'", { todo: "core: server/briefing.ts stuckOf does not see a run the approval timeout rejected" }, async () => {
  const { tick, brief, status, pass } = await asked();
  await pass(61_000);
  assert.deepEqual(status(), ["rejected"]);
  assert.deepEqual([brief().needs_you.map((i) => i.event_id), brief().quiet_ticks], [[tick], 0]);
});
