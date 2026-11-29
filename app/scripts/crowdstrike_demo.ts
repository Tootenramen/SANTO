// Click through the whole CrowdStrike example yourself, with a STAND-IN for CrowdStrike on this PC:
//   node scripts/crowdstrike_demo.ts
// It uses a new throwaway data folder and its own ports, so it cannot touch your real SANTO.
// Built from public docs. Not tested against CrowdStrike.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.ts";
import { makeAdmin } from "../server/http/admin.ts";
import { serve, setUpExample, STAND_IN_DEVICE } from "./crowdstrike_example.ts";

const PORT = 4792;
const dataDir = mkdtempSync(join(tmpdir(), "santo-demo-"));
const app = createApp({ dataDir, allowPrivate: true });
const token = randomBytes(24).toString("hex");
const ingress = await serve((req, res) => { app.ingress.handle(req, res).catch(() => { res.writeHead(500); res.end(); }); });
const admin = makeAdmin(app, token, [`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
await serve((req, res) => { admin(req, res).catch(() => { res.writeHead(500); res.end(); }); }, PORT)
  .catch((e) => { console.error(`The demo could not start: port ${PORT} is in use. (${(e as Error).message})`); process.exit(1); });
setInterval(() => app.tick(), 1000);

const example = await setUpExample(app, ingress.url);
const got = await example.pull();
await app.engine.idle();

console.log(`
SANTO CrowdStrike example. STAND-IN ONLY: nothing here talks to CrowdStrike.
${got.delivered} simulated alert pulled and handed to SANTO.

1. Open this (it is private to this demo):
   http://127.0.0.1:${PORT}/#token=${token}
2. Everything here lives only in this demo.
3. Open Approvals and approve "Network-contain STANDIN-LT-0042".
4. Come back here: the stand-in says what it received.
Ctrl+C ends the demo and deletes its data.
`);

let seen = 0;
setInterval(() => {
  for (const c of example.fake.calls.slice(seen)) if (c.path.startsWith("/devices/")) console.log(`>>> STAND-IN CrowdStrike received "${new URL(c.path, "http://x").searchParams.get("action_name")}" for device ${STAND_IN_DEVICE} and answered ${c.status}.`);
  seen = example.fake.calls.length;
}, 500);
process.on("SIGINT", () => { try { app.db.close(); rmSync(dataDir, { recursive: true, force: true }); } catch { /* the temp folder is cleared by Windows later */ } process.exit(0); });
