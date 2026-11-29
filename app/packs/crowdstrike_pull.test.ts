// The puller reads oldest first and asks again from the time it saved. If one alert SANTO will never accept (too large
// for the hook, or refused by the hook's schema) failed the whole pass, that time would not move and no newer alert
// would ever arrive. CrowdStrike here is a local stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { RequestListener, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { makeApp, startIngress } from "../tests/helpers.ts";
import { crowdstrikeFake } from "./fakes/crowdstrike.ts";
import { pullOnce } from "../scripts/crowdstrike_pull.ts";

const serve = (handler: RequestListener): Promise<{ url: string; server: Server }> => new Promise((resolve) => {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server }));
});
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const alert = (n: number, minutesAgo: number, extra = "") => ({ composite_id: `standin:ind:${n}`, created_timestamp: at(minutesAgo), severity: 30, name: `STAND-IN ${n}${extra}`, device: { device_id: "a".repeat(32), hostname: "H" } });

async function setUp(alerts: ReturnType<typeof alert>[]) {
  const app = makeApp();
  const ingress = await startIngress(app);
  const fake = crowdstrikeFake({ clientId: "i", clientSecret: "s", alerts });
  const falcon = await serve(fake.handler);
  const hook = app.createHook({ name: "small", auth: "bearer", max_body: 2048 });
  const options = { baseUrl: falcon.url, clientId: "i", clientSecret: "s", hookUrl: `${ingress.url}/hook/${hook.id}`, hookSecret: hook.secret!, since: at(60), allowLocalStandIn: true };
  const stored = () => (app.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
  const close = async () => { await ingress.close(); falcon.server.closeAllConnections(); falcon.server.close(); };
  return { options, stored, close };
}

test("an alert SANTO refuses does not hold back the ones after it, and is named", async () => {
  const x = await setUp([alert(1, 30), alert(2, 20, "x".repeat(5000)), alert(3, 10)]);
  try {
    const first = await pullOnce(x.options);
    assert.equal(first.delivered, 2);
    assert.deepEqual(first.refused, [{ id: "standin:ind:2", status: 413 }]);
    assert.equal(x.stored(), 2);
    // The saved time moved past the refused alert, to the newest one that arrived.
    const second = await pullOnce({ ...x.options, since: first.since });
    assert.deepEqual([second.refused, x.stored()], [[], 2]);
  } finally { await x.close(); }
});

test("when nothing in a pass is accepted the saved time stays, so a wrong hook loses no alert", async () => {
  const x = await setUp([alert(1, 30, "x".repeat(5000)), alert(2, 20, "x".repeat(5000))]);
  try {
    const r = await pullOnce(x.options);
    assert.deepEqual([r.delivered, r.refused.length, r.since], [0, 2, x.options.since]);
  } finally { await x.close(); }
});

test("a wrong hook secret still stops the pass at once", async () => {
  const x = await setUp([alert(1, 30), alert(2, 20)]);
  try {
    await assert.rejects(pullOnce({ ...x.options, hookSecret: "wrong" }), /HTTP 401/);
    assert.equal(x.stored(), 0);
  } finally { await x.close(); }
});
