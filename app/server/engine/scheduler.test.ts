import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, tmp } from "../../tests/helpers.ts";

test("schedule trigger: arms from now, fires each window once, collapses downtime into one fire, re-arms on edit", async () => {
  let clock = Date.parse("2026-10-27T10:07:00Z");
  const app = makeApp({ now: () => clock });
  const wf = (expr: string) => app.saveWorkflow({ id: "every15", name: "e", trigger: { schedule: expr }, steps: [{ id: "l", type: "log", message: "fired {{ event.body.fire_at }} missed={{ event.body.missed }}" }] });
  assert.deepEqual(wf("*/15 * * * *").errors, []);
  assert.deepEqual(app.tick().scheduled, [], "first tick only arms (10:15)");
  clock = Date.parse("2026-10-27T10:14:59Z");
  assert.deepEqual(app.tick().scheduled, []);
  clock = Date.parse("2026-10-27T10:15:00Z");
  assert.equal(app.tick().scheduled.length, 1);
  assert.deepEqual(app.tick().scheduled, [], "the same window never fires twice");
  clock = Date.parse("2026-10-27T12:01:00Z"); // down for 1h46m: 10:30 .. 12:00 is 7 windows
  const fired = app.tick().scheduled;
  assert.equal(fired.length, 1, "downtime fires once, not seven times");
  await app.engine.idle();
  const msg = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=?").get(fired[0]!) as { output_json: string }).output_json).message;
  assert.equal(msg, `fired ${Date.parse("2026-10-27T10:30:00Z")} missed=6`);
  const ev = app.db.prepare("SELECT hook_id, source, method FROM events ORDER BY seq DESC LIMIT 1").get() as Record<string, string>;
  assert.deepEqual({ ...ev }, { hook_id: "schedule", source: "schedule", method: "SCHEDULE" });

  assert.equal(app.saveWorkflow({ id: "every15", name: "e", trigger: { schedule: "0 0 * * *" }, steps: [{ id: "l", type: "log", message: "x" }] }).ok, true);
  clock = Date.parse("2026-10-27T12:15:00Z");
  assert.deepEqual(app.tick().scheduled, [], "an edited schedule re-arms instead of firing the old window");
  clock = Date.parse("2026-10-28T00:00:00Z");
  assert.equal(app.tick().scheduled.length, 1);

  for (const bad of [{ schedule: "bad" }, { hook: "*", schedule: "* * * * *" }, {}]) assert.equal(app.saveWorkflow({ id: "x", name: "x", trigger: bad, steps: [{ id: "l", type: "log", message: "x" }] }).ok, false, JSON.stringify(bad));
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='schedule.fired'").get() as { n: number }).n, 3);
  assert.equal(app.audit.verify().ok, true);
});

test("schedule workflows never match hook events, and a disabled workflow stops firing", async () => {
  let clock = Date.parse("2026-10-27T10:00:30Z");
  const app = makeApp({ now: () => clock });
  const hook = app.createHook({ name: "h", auth: "none" });
  app.saveWorkflow({ id: "s", name: "s", trigger: { schedule: "* * * * *" }, steps: [{ id: "l", type: "log", message: "x" }] });
  assert.deepEqual(app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs, []);
  app.tick();
  app.db.prepare("UPDATE workflows SET enabled=0 WHERE id='s'").run();
  clock += 5 * 60_000;
  assert.deepEqual(app.tick().scheduled, []);
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM schedules").get() as { n: number }).n, 0, "state for a disabled schedule is dropped");
});

test("F16 persistence: a restart (new app over the same data dir) keeps the schedule, fires the missed window once, and GET list shows it", async () => {
  let clock = Date.parse("2026-11-21T10:07:00Z");
  const dir = tmp();
  const a = makeApp({ dataDir: dir, now: () => clock });
  a.saveWorkflow({ id: "hourly", name: "hourly", trigger: { schedule: "0 * * * *" }, steps: [{ id: "l", type: "log", message: "x" }] });
  a.tick(); // arms 11:00
  assert.deepEqual(a.scheduler.list().map((r) => [r.workflow_id, r.expr, r.next_at, r.last_fired_at]), [["hourly", "0 * * * *", Date.parse("2026-11-21T11:00:00Z"), null]]);
  a.db.close();
  clock = Date.parse("2026-11-21T14:30:00Z"); // down across 11:00, 12:00, 13:00, 14:00
  const b = makeApp({ dataDir: dir, now: () => clock });
  assert.equal(b.scheduler.list().length, 1, "schedule row survived the restart");
  const fired = b.tick().scheduled;
  assert.equal(fired.length, 1, "missed windows collapse to one fire");
  await b.engine.idle();
  assert.deepEqual(b.scheduler.list().map((r) => [r.next_at, r.last_fired_at]), [[Date.parse("2026-11-21T15:00:00Z"), clock]]);
  assert.deepEqual(b.tick().scheduled, [], "nothing re-fires after the catch-up");
  assert.equal(b.audit.verify().ok, true);
});
