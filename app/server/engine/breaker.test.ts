// Action circuit breaker: `limits.max_actions_per_hour` caps the real side effects (http + pack actions, nested ones and agent
// tool calls included) one workflow may perform in a sliding hour. Past it, the step fails with breaker_tripped and the run is
// dead-lettered: resuming is a human decision (requeue), raising the limit is an audited workflow edit. Dry runs never count.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

const part = (b: string) => ({ method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(b), authReason: "t", source: "t" });

test("breaker: the N+1th side effect in an hour is refused, audited once, dead-lettered; the window slides; dry runs are free", async () => {
  let hits = 0;
  const target = await listen((_req, res) => { hits++; res.end("{}"); });
  let now = 1_800_000_000_000;
  const app = makeApp({ now: () => now });
  try {
    const hook = app.createHook({ name: "edr", auth: "none" });
    const wf = { id: "isolate", name: "isolate", trigger: { hook: hook.id }, limits: { max_actions_per_hour: 3 }, steps: [
      { id: "each", type: "foreach", items: "{{ event.body.hosts }}", do: { type: "http", method: "POST", url: `${target.url}/isolate` } },
    ] };
    assert.equal(app.saveWorkflow(wf).ok, true);
    const fire = async (hosts: string[]) => { const r = app.ingress.ingest(app.ingress.hook(hook.id)!, part(JSON.stringify({ hosts }))).runs[0]!; await app.engine.idle(); return app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(r) as { status: string; error: string | null }; };
    assert.equal((await fire(["a", "b"])).status, "succeeded");
    const second = await fire(["c", "d"]);
    assert.equal(second.status, "failed");
    assert.match(String(second.error), /breaker_tripped/);
    assert.equal(hits, 3, "exactly the budget reached the target");
    assert.equal((await fire(["e"])).status, "failed");
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='workflow.breaker_tripped'").get() as { n: number }).n, 1, "audited once per window, not per refusal");
    assert.ok(app.db.prepare("SELECT 1 FROM dead_letters").get(), "refused runs wait in the dead-letter queue for a human");
    // Dry runs (simulation) never spend the budget and are never refused by it.
    const ev = (app.db.prepare("SELECT id FROM events ORDER BY seq LIMIT 1").get() as { id: string }).id;
    const dry = await app.dryRun("isolate", ev);
    assert.equal((dry as { outcome: string }).outcome, "succeeded", JSON.stringify(dry));
    now += 3_601_000; // the window slides
    assert.equal((await fire(["f"])).status, "succeeded");
    assert.equal(hits, 4);
  } finally { await target.close(); }
});

test("breaker: limits are validated", () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  for (const limits of [{ max_actions_per_hour: 0 }, { max_actions_per_hour: 1.5 }, { max_actions_per_hour: 2_000_000 }, { other: 1 }, "x"]) {
    const r = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, limits, steps: [{ id: "l", type: "log", message: "x" }] } as never) as { ok: boolean };
    assert.equal(r.ok, false, JSON.stringify(limits));
  }
});
