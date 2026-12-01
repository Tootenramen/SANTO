// `crowdstrike_pull --once` exits non-zero when passAndSave says the pass was not clean. There are two reasons, an alert
// SANTO refused and a pass that stopped, and each must do it alone. (packs' test has both in one pass.)
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { RequestListener, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, startIngress } from "./helpers.ts";
import { crowdstrikeFake } from "../packs/fakes/crowdstrike.ts";
import { passAndSave } from "../scripts/crowdstrike_pull.ts";

const serve = (handler: RequestListener): Promise<{ url: string; server: Server }> => new Promise((resolve) => {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server }));
});
const alert = (n: number, extra = "") => ({ composite_id: `standin:ind:${n}`, created_timestamp: new Date(Date.now() - (40 - n) * 60_000).toISOString(), severity: 30, name: `STAND-IN ${n}${extra}`, device: { device_id: "a".repeat(32), hostname: "H" } });

async function pass(alerts: ReturnType<typeof alert>[], rate?: number): Promise<{ clean: boolean; said: string }> {
  const app = makeApp();
  const ingress = await startIngress(app);
  const falcon = await serve(crowdstrikeFake({ clientId: "i", clientSecret: "s", alerts }).handler);
  const hook = app.createHook({ name: "small", auth: "bearer", max_body: 2048, ...(rate ? { rate_per_min: rate } : {}) });
  const said: string[] = [];
  try {
    const r = await passAndSave({ baseUrl: falcon.url, clientId: "i", clientSecret: "s", hookUrl: `${ingress.url}/hook/${hook.id}`, hookSecret: hook.secret!, since: new Date(Date.now() - 3_600_000).toISOString(), allowLocalStandIn: true },
      join(mkdtempSync(join(tmpdir(), "santo-pull-")), "state.json"), (line) => said.push(line));
    return { clean: r.clean, said: said.join("|") };
  } finally { await ingress.close(); falcon.server.closeAllConnections(); falcon.server.close(); }
}

test("a pass with everything accepted is clean", async () => {
  assert.equal((await pass([alert(1), alert(2)])).clean, true);
});

test("a refused alert alone makes the pass not clean", async () => {
  const r = await pass([alert(1), alert(2, "x".repeat(5000)), alert(3)]);
  assert.ok(r.said.includes("NOT delivered") && !r.said.includes("HTTP 429"), r.said);
  assert.equal(r.clean, false);
});

test("a stop alone makes the pass not clean", async () => {
  const r = await pass([alert(1), alert(2), alert(3)], 1);
  assert.ok(r.said.includes("HTTP 429") && !r.said.includes("NOT delivered"), r.said);
  assert.equal(r.clean, false);
});
