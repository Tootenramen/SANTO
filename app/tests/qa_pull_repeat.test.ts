// The CrowdStrike puller asks again from the newest time it saved, so that alert comes back on every pass and SANTO
// ignores it as a repeat. The count says what is new; the saved time still moves when the hook accepts anything. The
// test packs wrote for this is still marked todo, and a todo test cannot fail a run. CrowdStrike here is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { RequestListener, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { makeApp, startIngress } from "./helpers.ts";
import { crowdstrikeFake } from "../packs/fakes/crowdstrike.ts";
import { pullOnce } from "../scripts/crowdstrike_pull.ts";

const serve = (handler: RequestListener): Promise<{ url: string; server: Server }> => new Promise((resolve) => {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server }));
});
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const alert = (n: number, minutesAgo: number, extra = "") => ({ composite_id: `standin:ind:${n}`, created_timestamp: at(minutesAgo), severity: 30, name: `STAND-IN ${n}${extra}`, device: { device_id: "a".repeat(32), hostname: "H" } });

test("a repeat is not counted as handed over, and an accepted repeat still moves the saved time", async () => {
  const alerts = [alert(1, 30), alert(2, 10)];
  const app = makeApp();
  const ingress = await startIngress(app);
  const falcon = await serve(crowdstrikeFake({ clientId: "i", clientSecret: "s", alerts }).handler);
  const hook = app.createHook({ name: "small", auth: "bearer", max_body: 2048 });
  const options = { baseUrl: falcon.url, clientId: "i", clientSecret: "s", hookUrl: `${ingress.url}/hook/${hook.id}`, hookSecret: hook.secret!, since: at(60), allowLocalStandIn: true };
  try {
    const first = await pullOnce(options);
    assert.deepEqual([first.delivered, first.since], [2, alerts[1]!.created_timestamp]);
    const quiet = await pullOnce({ ...options, since: first.since });
    assert.deepEqual([quiet.delivered, quiet.since], [0, first.since]);
    // Asked again from before both: two repeats and one alert the hook refuses. Nothing is new, and the repeats show the
    // hook works, so the time moves to the newest of them and not past the refused one.
    alerts.push(alert(3, 5, "x".repeat(5000)));
    const again = await pullOnce({ ...options, since: at(60) });
    assert.deepEqual([again.delivered, again.refused.map((r) => r.status), again.since], [0, [413], alerts[1]!.created_timestamp]);
  } finally { await ingress.close(); falcon.server.closeAllConnections(); falcon.server.close(); }
});
