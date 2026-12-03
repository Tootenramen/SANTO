// node --disable-warning=ExperimentalWarning server/main.ts [--data ./data] [--ingress-port 4781] [--admin-port 4782] [--ingress-host 127.0.0.1]
import http from "node:http";
import https from "node:https";
import { tlsFromEnv, tlsServerOptions } from "./security/tls.ts";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join, resolve } from "node:path";
import { createApp } from "./app.ts";
import { makeAdmin } from "./http/admin.ts";
import { makeTenantRuntime } from "./tenant_runtime.ts";
import { runGateFrom } from "./engine/run_gate.ts";

const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1]! : d; };
const dataDir = resolve(arg("data", "./data"));
const ingressPort = Number(arg("ingress-port", "4781"));
const adminPort = Number(arg("admin-port", "4782"));
const ingressHost = arg("ingress-host", "127.0.0.1");

// One running app per data directory, whatever ports it asks for: a second one would run the first one's stored work again.
// An exclusive SQLite lock, held until this process ends: the operating system drops it after a crash, so it cannot go stale.
mkdirSync(dataDir, { recursive: true });
const instance = new DatabaseSync(join(dataDir, "instance.lock"));
try { instance.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE"); }
catch (e) {
  console.error(/locked|busy/i.test((e as Error).message)
    ? `SANTO could not start: another SANTO is already running on the data in ${dataDir}. Stop it, or pass --data <another directory>.`
    : `SANTO could not start: cannot lock ${dataDir}: ${(e as Error).message}`);
  process.exit(1);
}
process.on("exit", () => instance.close()); // also keeps the handle, and so the lock, alive for the whole run

const runGate = runGateFrom(process.env.SANTO_MAX_CONCURRENT_TOTAL); // the default app and every tenant together; unset: no cap
const app = createApp({ dataDir, autoLocalModels: true, runGate }); // tenants do not pick local models up by themselves: only an explicit config reaches them
const tokenPath = join(dataDir, "api.token");
if (!existsSync(tokenPath)) writeFileSync(tokenPath, randomBytes(24).toString("hex"), { mode: 0o600 });
const token = readFileSync(tokenPath, "utf8").trim();

const tls = tlsFromEnv(); // SANTO_TLS_CERT + SANTO_TLS_KEY (+ SANTO_TLS_CLIENT_CA for mTLS); a half configuration throws
// PAR-10: `/t/<id>/...` goes to that tenant's own app (data/tenants/<id>/); everything else to the default app. Provision with scripts/tenant.ts.
const adminHosts = [`127.0.0.1:${adminPort}`, `localhost:${adminPort}`];
const ingressBase = `${tls ? "https" : "http"}://${ingressHost}:${ingressPort}`;
const adminInfo = { ingress_base: ingressBase, ingress_host: ingressHost, data_dir: dataDir, claude_url: process.env.SANTO_CLAUDE_URL, mission_control_url: process.env.SANTO_MISSION_CONTROL_URL };
const handleAdmin = makeAdmin(app, token, adminHosts, adminInfo);
const tenants = makeTenantRuntime({
  dataDir, ingressBase, defaultApp: app, create: (dir) => createApp({ dataDir: dir, runGate, maxConcurrent: Math.max(1, Number(process.env.SANTO_TENANT_MAX_CONCURRENT) || 2) }), // per-tenant run cap so one tenant cannot starve the host
  makeAdmin: (a, tok, dir, base) => makeAdmin(a, tok, adminHosts, { ...adminInfo, claude_url: undefined, mission_control_url: undefined, data_dir: dir, ingress_base: base }), defaultAdmin: handleAdmin,
});
// Nothing touches stored runs until BOTH ports are ours: a second `npm start` on the same data would otherwise "recover" the
// live instance's runs (fail the ones mid-side-effect, execute the queued ones twice) before it failed to bind.
let ready = false;
const whenReady = (handler: http.RequestListener): http.RequestListener => (req, res) => {
  if (ready) return handler(req, res);
  res.writeHead(503, { "retry-after": "1" }); res.end();
};
const ingress = tls ? https.createServer(tlsServerOptions(tls), whenReady(tenants.ingress)) : http.createServer(whenReady(tenants.ingress));
ingress.headersTimeout = 10_000; ingress.requestTimeout = 15_000; ingress.maxHeadersCount = 60;
app.setPublicUrl(ingressBase); // end-user task links (PAR-9); SANTO_PUBLIC_URL overrides for a tunnel/proxy
// CORE-12: a handler exception (a client aborting mid-body, a bug) answers 500 (tenant_runtime.ts); it must never take the process down.
const admin = http.createServer(whenReady(tenants.admin));
admin.headersTimeout = 10_000; admin.requestTimeout = 30_000;

// A listener that cannot bind ends the process with the reason: half an app (a console with no webhook listener, or the reverse) is worse than none.
const cannotListen = (host: string, port: number, flag: string) => (e: NodeJS.ErrnoException) => {
  console.error(`SANTO could not start: ${e.code === "EADDRINUSE" ? `${host}:${port} is already in use (is SANTO already running?). Stop that process or pass ${flag} <port>.` : `cannot listen on ${host}:${port}: ${e.message}`}`);
  process.exit(1);
};
ingress.once("error", cannotListen(ingressHost, ingressPort, "--ingress-port"));
admin.once("error", cannotListen("127.0.0.1", adminPort, "--admin-port"));
function start() {
  const rec = app.engine.recover();
  if (rec.resumed.length || rec.interrupted.length) console.log(`recovery resumed ${rec.resumed.length} run(s), failed ${rec.interrupted.length} interrupted mid-side-effect`);
  const nTenants = tenants.loadAll(); // recovers each tenant's runs
  if (nTenants) console.log(`tenants  ${nTenants} loaded (/t/<id>/...)`);
  setInterval(() => { app.tick(); tenants.tick(); }, 1000).unref(); // durable wait timers + schedule triggers
  ready = true;
  console.log(`ingress  ${tls ? "https" : "http"}://${ingressHost}:${ingressPort}/hook/<id>   (webhook listener${tls?.clientCa ? ", mutual TLS" : ""})`);
  console.log(`admin    http://127.0.0.1:${adminPort}/   (loopback only)`);
  const firstRun = (app.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n === 0;
  if (firstRun) {
    // The console reads #token= once and wipes it from history. The bootstrap token stops working after the first user exists.
    console.log(`console  http://127.0.0.1:${adminPort}/#token=${token}   (first run: open this, then create your admin user)`);
    console.log(`token    ${token}   (also in ${tokenPath})`);
  } else console.log(`console  http://127.0.0.1:${adminPort}/   (sign in)`);
  // Say where event text can go, in order: a local route falls back to the hosted provider when a key is set.
  console.log(`AI       ${app.ai.name}${app.localModels.length ? ` (${[...app.localModels, ...(process.env.ANTHROPIC_API_KEY ? ["the HOSTED provider"] : []), "offline rules"].join(", then ")}${app.localModels.length > 1 ? "; workflow AI steps try VERDE first" : ""})` : ""}`);
}
ingress.listen(ingressPort, ingressHost, () => admin.listen(adminPort, "127.0.0.1", start));
if (!tls && ingressHost !== "127.0.0.1" && ingressHost !== "localhost") console.warn("WARNING: ingress is exposed beyond loopback. Put TLS (a reverse proxy or tunnel) in front of it.");
