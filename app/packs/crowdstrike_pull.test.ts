// The puller reads oldest first and asks again from the time it saved. If one alert SANTO will never accept (too large
// for the hook, or refused by the hook's schema) failed the whole pass, that time would not move and no newer alert
// would ever arrive. CrowdStrike here is a local stand-in.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { RequestListener, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { makeApp, startIngress } from "../tests/helpers.ts";
import { crowdstrikeFake } from "./fakes/crowdstrike.ts";
import { passAndSave, pullOnce } from "../scripts/crowdstrike_pull.ts";
import type { PassStopped } from "../scripts/crowdstrike_pull.ts";

const serve = (handler: RequestListener): Promise<{ url: string; server: Server }> => new Promise((resolve) => {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server }));
});
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const alert = (n: number, minutesAgo: number, extra = "") => ({ composite_id: `standin:ind:${n}`, created_timestamp: at(minutesAgo), severity: 30, name: `STAND-IN ${n}${extra}`, device: { device_id: "a".repeat(32), hostname: "H" } });

async function setUp(alerts: ReturnType<typeof alert>[], o: { rate?: number; now?: () => number } = {}) {
  const app = makeApp(o.now ? { now: o.now } : {});
  const ingress = await startIngress(app);
  const fake = crowdstrikeFake({ clientId: "i", clientSecret: "s", alerts });
  const falcon = await serve(fake.handler);
  const hook = app.createHook({ name: "small", auth: "bearer", max_body: 2048, ...(o.rate ? { rate_per_min: o.rate } : {}) });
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

// A repeat costs the hook's rate allowance too. If a pass that hits the limit forgot what it had handed over, each next
// pass would spend the whole allowance on the same alerts and never reach the rest (security's finding).
test("a pass stopped by the hook's rate limit keeps what it handed over, so later alerts arrive", async () => {
  let clock = Date.now();
  const x = await setUp([1, 2, 3, 4, 5, 6].map((n) => alert(n, 40 - n)), { rate: 3, now: () => clock });
  try {
    let since = x.options.since;
    for (let pass = 0; pass < 5; pass++) {
      try { since = (await pullOnce({ ...x.options, since })).since; }
      catch (e) {
        assert.match((e as Error).message, /HTTP 429/);
        since = (e as PassStopped).progress.since;
      }
      clock += 60_000;
    }
    assert.equal(x.stored(), 6);
  } finally { await x.close(); }
});

// The same through what the command runs: the saved file is what the next start reads.
test("the command saves the time of what was handed over when a pass stops, and names a refused alert", async () => {
  const x = await setUp([alert(1, 30), alert(2, 20, "x".repeat(5000)), alert(3, 15), alert(4, 10), alert(5, 5)], { rate: 3 });
  const state = join(mkdtempSync(join(tmpdir(), "santo-pull-")), "state.json");
  const said: string[] = [];
  try {
    const r = await passAndSave(x.options, state, (line) => said.push(line));
    assert.equal(r.clean, false);
    assert.equal(x.stored(), 3);
    assert.equal((JSON.parse(readFileSync(state, "utf8")) as { since: string }).since, r.since);
    assert.notEqual(r.since, x.options.since);
    assert.ok(said.some((l) => l.includes("3 alert(s) handed")), said.join("|"));
    assert.ok(said.some((l) => l.includes("NOT delivered") && l.includes("standin:ind:2")), said.join("|"));
    assert.ok(said.some((l) => l.includes("HTTP 429")), said.join("|"));
  } finally { await x.close(); }
});

// Every pass asks again from the newest time it saved, so the newest alert comes back each minute. SANTO answers a
// repeat 200 with `duplicate: true`; counting it said "1 alert(s) handed to SANTO" for a quiet account (docs' report).
test("a repeat SANTO ignores is not counted as handed over, and still shows the hook is accepting", async () => {
  const alerts = [alert(1, 30), alert(2, 10)];
  const x = await setUp(alerts);
  try {
    const first = await pullOnce(x.options);
    assert.equal(first.delivered, 2);
    const quiet = await pullOnce({ ...x.options, since: first.since });
    assert.deepEqual([quiet.delivered, quiet.since, x.stored()], [0, first.since, 2]);
    // A refused alert after it: the accepted repeat is proof the hook works, so the time still moves to that repeat only.
    alerts.push(alert(3, 5, "x".repeat(5000)));
    const withRefused = await pullOnce({ ...x.options, since: first.since });
    assert.deepEqual([withRefused.delivered, withRefused.refused.map((r) => r.status), withRefused.since], [0, [413], first.since]);
  } finally { await x.close(); }
});
