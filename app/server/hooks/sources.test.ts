// CORE-7 proof: a poll source feeds the normal pipeline; re-polls are deduplicated; egress is allowlisted; failures back off.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";
import { SOURCE_LIMITS } from "./sources.ts";

test("poll source: items become events + runs once; secrets masked; egress refused; failures back off", async () => {
  let items: unknown[] = [{ id: 1, sev: "high" }, { id: 2, sev: "low" }];
  let fail = false;
  const auths: string[] = [];
  const target = await listen((req, res) => { auths.push(String(req.headers.authorization)); if (fail) { res.writeHead(503); return void res.end(); } res.end(JSON.stringify({ data: { alerts: items } })); });
  try {
    let clock = 1_800_000_000_000;
    const app = makeApp({ now: () => clock });
    app.secrets.set("SIEM_KEY", "siem-secret-value");
    assert.deepEqual(SOURCE_LIMITS, { minIntervalS: 30, maxIntervalS: 86400, maxItems: 500, maxBackoffS: 3600 });
    assert.match(app.sources.create({ name: "x", url: `${target.url}/a`, interval_s: 5, egress_allow: [] }).errors.join(), /interval_s must be 30..86400.*egress_allow required/);
    const s = app.sources.create({ name: "siem", url: `${target.url}/alerts`, interval_s: 60, headers: { authorization: "Bearer {{ secrets.SIEM_KEY }}" }, items_path: "data.alerts", id_path: "id", egress_allow: [`127.0.0.1:${target.port}`] });
    assert.equal(s.ok, true);
    app.saveWorkflow({ id: "w", name: "w", trigger: { hook: s.hook_id!, when: "event.body.sev == 'high'" }, steps: [{ id: "l", type: "log", message: "alert {{ event.body.id }}" }] });

    assert.deepEqual((await app.sources.poll()).map((r) => [r.status, r.new_events]), [["ok", 2]]);
    assert.equal(auths[0], "Bearer siem-secret-value");
    assert.deepEqual(await app.sources.poll(), [], "not due again until interval_s has passed");
    clock += 60_000;
    items = [{ id: 2, sev: "low" }, { id: 3, sev: "high" }];
    assert.deepEqual((await app.sources.poll()).map((r) => r.new_events), [1], "id 2 was already ingested");
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM events WHERE source LIKE 'source:%'").get() as { n: number }).n, 3);
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM runs WHERE status='succeeded'").get() as { n: number }).n, 2, "the high alerts (1 and 3) ran");

    assert.equal(app.ingress.hook(s.hook_id!)!.enabled, 0, "nobody can POST into a source's hook");

    fail = true; clock += 60_000;
    assert.deepEqual((await app.sources.poll()).map((r) => r.status), ["http 503"]);
    const row = app.db.prepare("SELECT next_at, fails FROM sources WHERE id=?").get(s.id!) as { next_at: number; fails: number };
    assert.deepEqual([row.fails, row.next_at - clock], [1, 120_000], "backoff doubles the interval");

    const evil = app.sources.create({ name: "evil", url: "http://169.254.169.254/latest", interval_s: 60, egress_allow: ["api.example.com"] });
    const out = await app.sources.poll();
    assert.match(out.find((r) => r.source === evil.id)!.status, /not on the allowlist/);
    assert.ok(!JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()).includes("siem-secret-value"));
  } finally { await target.close(); }
});
