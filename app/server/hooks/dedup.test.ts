// CORE-6: dedup windows. The same alert key within the window is stored (raw events are kept, audited) but starts no runs.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

test("dedup window: repeats inside the window start no runs; after the window, or with another key, runs start", async () => {
  let clock = 1_800_000_000_000;
  const app = makeApp({ now: () => clock });
  const hook = app.createHook({ name: "edr", auth: "none", dedup_path: "alert.id", dedup_window_s: 300 });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "l", type: "log", message: "x" }] });
  const send = (aid: string) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ alert: { id: aid } })), authReason: "t", source: "t" });
  const first = send("A-1");
  assert.equal(first.runs.length, 1);
  clock += 60_000;
  const again = send("A-1");
  assert.deepEqual([again.runs.length, again.deduplicated_of], [0, first.event_id]);
  assert.equal(send("B-7").runs.length, 1, "another key is not a duplicate");
  clock += 301_000;
  assert.equal(send("A-1").runs.length, 1, "outside the window it is new again");
  await app.engine.idle();
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n, 4, "every event is stored");
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='event.deduplicated'").get() as { n: number }).n, 1);
  assert.throws(() => app.createHook({ name: "x", dedup_path: "a..b", dedup_window_s: 5 }), /paths look like/);
  assert.throws(() => app.createHook({ name: "x", dedup_path: "a", dedup_window_s: 0 }), /1..86400/);
});
