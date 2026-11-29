// A CrowdStrike-shaped alert, pulled and handed to SANTO, waits for a person and then contains exactly that host.
// CrowdStrike here is a local stand-in: this proves what SANTO sends, not that the real service accepts it.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress } from "./helpers.ts";
import { setUpExample } from "../scripts/crowdstrike_example.ts";
import { checkUrls, pullOnce } from "../scripts/crowdstrike_pull.ts";

test("pull -> case -> approval -> containment, once, and nothing is contained before the yes", async () => {
  const app = makeApp();
  const ingress = await startIngress(app);
  const x = await setUpExample(app, ingress.url);
  const count = (sql: string) => (app.db.prepare(sql).get() as { n: number }).n;
  const actions = () => x.fake.calls.filter((c) => c.path.startsWith("/devices/"));
  try {
    assert.equal((await x.pull()).delivered, 1);
    await app.engine.idle();
    assert.deepEqual([count("SELECT COUNT(*) AS n FROM cases"), count("SELECT COUNT(*) AS n FROM approvals WHERE status='pending'"), actions().length], [1, 1, 0]);
    await x.pull(); // the same alert again: kept out by its composite_id
    await app.engine.idle();
    assert.deepEqual([count("SELECT COUNT(*) AS n FROM events"), count("SELECT COUNT(*) AS n FROM runs")], [1, 1]);
    app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE status='pending'").get() as { id: string }).id, "approved", "dana");
    await app.engine.idle();
    assert.deepEqual(actions().map((c) => [c.path, c.status]), [["/devices/entities/devices-actions/v2?action_name=contain", 202]]);
    assert.equal((app.db.prepare("SELECT status FROM runs").get() as { status: string }).status, "succeeded");
    assert.equal(app.audit.verify().ok, true);
  } finally { await ingress.close(); x.falcon.server.closeAllConnections(); x.falcon.server.close(); }
});

test("the CrowdStrike keys go only to CrowdStrike, and the hook secret only to this PC or https", async () => {
  const ok = { baseUrl: "https://api.us-2.crowdstrike.com", clientId: "i", clientSecret: "s", hookUrl: "http://127.0.0.1:4781/hook/a", hookSecret: "h", since: new Date().toISOString() };
  checkUrls(ok);
  for (const bad of [{ baseUrl: "https://api.crowdstrike.com.evil.test" }, { baseUrl: "http://api.crowdstrike.com" }, { baseUrl: "http://127.0.0.1:9" }, { hookUrl: "http://santo.example.test/hook/a" }])
    await assert.rejects(pullOnce({ ...ok, ...bad }), /refusing|must be/, JSON.stringify(bad));
});
