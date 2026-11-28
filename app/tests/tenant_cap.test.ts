import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createApp } from "../server/app.ts";
import { TenantHost } from "../server/security/tenancy.ts";
import { sign } from "../server/security/signature.ts";
import { tmp } from "./helpers.ts";

// PAR-10: server/main.ts gives each tenant app maxConcurrent = SANTO_TENANT_MAX_CONCURRENT (default 2) so one tenant cannot
// starve the host. The cap is wiring in main.ts, so only a spawned server proves it. A preload wraps Engine.prototype.execute
// with a 1 s hold (ingest fsyncs ~80 ms per event, so the hold must outlast the flood) and logs how many runs of that engine
// execute at once; the test floods one tenant and reads the peak. Mutants tenant-cap-dropped/-default (qa/mutation) prove it bites.
const here = import.meta.dirname;
const ENGINE = pathToFileURL(join(here, "..", "server", "engine", "engine.ts")).href;
const PRELOAD = `
  import { Engine } from ${JSON.stringify(ENGINE)};
  import { appendFileSync } from "node:fs";
  const live = new WeakMap();
  const orig = Engine.prototype.execute;
  Engine.prototype.execute = async function (runId) {
    const n = (live.get(this) ?? 0) + 1; live.set(this, n);
    appendFileSync(process.env.HF_CAP_LOG, JSON.stringify({ start: runId, live: n }) + "\\n");
    try { await new Promise((r) => setTimeout(r, 1000)); return await orig.call(this, runId); }
    finally { live.set(this, live.get(this) - 1); appendFileSync(process.env.HF_CAP_LOG, JSON.stringify({ end: runId }) + "\\n"); }
  };`;
const MAIN = join(here, "..", "server", "main.ts");
const EVENTS = 5;

const freePort = () => new Promise<number>((res, rej) => {
  const s = net.createServer().once("error", rej).listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); });
});

async function peak(cap: string | undefined): Promise<number> {
  const data = join(tmp(), "data");
  const dir = new TenantHost<never>({ root: data, factory: () => { throw new Error("not used"); } }).provision("acme");
  const app = createApp({ dataDir: dir });
  const hook = app.createHook({ name: "flood", rate_per_min: 100000 });
  const saved = app.saveWorkflow({ id: "w", name: "log", trigger: { hook: hook.id }, steps: [{ id: "l", type: "log", message: "seen {{ event.body.i }}" }] });
  assert.equal(saved.ok, true, saved.errors.join("; "));
  app.db.close();

  const log = join(data, "cap.log");
  const [ingressPort, adminPort] = [await freePort(), await freePort()];
  const env: NodeJS.ProcessEnv = { ...process.env, HF_CAP_LOG: log };
  delete env.ANTHROPIC_API_KEY; delete env.SANTO_PUBLIC_URL; delete env.SANTO_TENANT_MAX_CONCURRENT;
  if (cap !== undefined) env.SANTO_TENANT_MAX_CONCURRENT = cap;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", `data:text/javascript,${encodeURIComponent(PRELOAD)}`, MAIN,
    "--data", data, "--ingress-port", String(ingressPort), "--admin-port", String(adminPort)], { env, stdio: ["ignore", "pipe", "pipe"] });
  const exited = new Promise<void>((r) => child.once("exit", () => r()));
  try {
    let out = "", err = "";
    child.stderr.on("data", (c) => (err += c));
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error(`server did not start: ${err}`)), 20_000);
      child.stdout.on("data", (c) => { out += c; if (/^ingress /m.test(out) && /^admin /m.test(out)) { clearTimeout(t); res(); } });
      child.once("exit", (code) => { clearTimeout(t); rej(new Error(`server exited ${code}: ${err}`)); });
    });
    const send = (i: number) => new Promise<number>((res, rej) => {
      const body = JSON.stringify({ i });
      // node:http with agent:false: a keep-alive fetch() socket outliving the test aborts libuv under --test-force-exit
      const rq = http.request({ host: "127.0.0.1", port: ingressPort, path: `/t/acme${hook.url}`, method: "POST", agent: false,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-santo-signature": sign(hook.secret!, body, Math.floor(Date.now() / 1000)) } }, (rs) => {
        rs.resume(); rs.on("end", () => res(rs.statusCode ?? 0));
      });
      rq.on("error", rej); rq.end(body);
    });
    assert.deepEqual(await Promise.all(Array.from({ length: EVENTS }, (_, i) => send(i))), Array(EVENTS).fill(202));
    const lines = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { live?: number; end?: string }) : []);
    const until = Date.now() + 20_000;
    while (lines().filter((l) => l.end).length < EVENTS) {
      assert.ok(Date.now() < until, `runs did not finish: ${JSON.stringify(lines())} ${err}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    return Math.max(...lines().map((l) => l.live ?? 0));
  } finally {
    child.kill();
    await exited;
  }
}

test("tenant run cap: SANTO_TENANT_MAX_CONCURRENT bounds one tenant's concurrent runs in the spawned server; default 2", async () => {
  assert.equal(await peak("1"), 1);
  assert.equal(await peak("3"), 3);
  assert.equal(await peak(undefined), 2);
  assert.equal(await peak("junk"), 2); // not a number -> the default, never 0 or unbounded
});
