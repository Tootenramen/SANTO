// Blast-radius guard: limits.max_runs_per_minute caps runs per workflow per 60 s; over the cap events are stored but start
// nothing (one throttled audit row per minute), or with on_limit "pause" the workflow disables itself until a human acts.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

function setup(limits: unknown) {
  const clock = { t: 1_800_000_000_000 };
  const app = makeApp({ now: () => clock.t });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "w", name: "w", limits, trigger: { hook: hook.id }, steps: [{ id: "l", type: "log", message: "x" }] });
  const fire = () => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ n: Math.random() })), authReason: "t", source: "t" }).runs.length;
  const count = (sql: string) => (app.db.prepare(sql).get() as { n: number }).n;
  return { app, clock, fire, count, saved };
}

test("limits: skip over the cap, one audit row per minute, resumes when the window slides", async () => {
  const { app, clock, fire, count } = setup({ max_runs_per_minute: 3 });
  const started = Array.from({ length: 10 }, fire).reduce((a, b) => a + b, 0);
  await app.engine.idle();
  assert.equal(started, 3);
  assert.equal(count("SELECT COUNT(*) n FROM events"), 10, "every event is still stored (replayable)");
  assert.equal(count("SELECT COUNT(*) n FROM audit WHERE action='workflow.throttled'"), 1);
  clock.t += 61_000;
  assert.equal(fire(), 1, "the window slid");
  assert.equal(count("SELECT enabled n FROM workflows"), 1);
});

test("limits: on_limit pause disables the workflow and says so", async () => {
  const { app, fire, count } = setup({ max_runs_per_minute: 2, on_limit: "pause" });
  fire(); fire();
  assert.equal(fire(), 0);
  await app.engine.idle();
  assert.equal(count("SELECT enabled n FROM workflows"), 0);
  assert.equal(count("SELECT COUNT(*) n FROM audit WHERE action='workflow.auto_paused'"), 1);
  assert.equal(fire(), 0, "paused: nothing starts until a human re-enables it");
});

test("limits: validated at save", () => {
  for (const bad of [{ max_runs_per_minute: 0 }, { max_runs_per_minute: 1.5 }, { max_runs_per_minute: 5, on_limit: "explode" }, "x"]) assert.equal(setup(bad).saved.ok, false, JSON.stringify(bad));
});
