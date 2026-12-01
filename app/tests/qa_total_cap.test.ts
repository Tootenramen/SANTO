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

// SANTO_MAX_CONCURRENT_TOTAL caps the default app and every tenant together. server/engine/run_gate.test.ts gives two apps one
// gate itself; that server/main.ts gives its apps that gate only a spawned server shows. Same harness as tenant_cap.test.ts,
// counting running runs across all engines, with events sent to the default app and to a tenant.
const here = import.meta.dirname;
const ENGINE = pathToFileURL(join(here, "..", "server", "engine", "engine.ts")).href;
const PRELOAD = `
  import { Engine } from ${JSON.stringify(ENGINE)};
  import { appendFileSync } from "node:fs";
  let live = 0;
  const orig = Engine.prototype.execute;
  Engine.prototype.execute = async function (runId) {
    const n = ++live;
    appendFileSync(process.env.HF_CAP_LOG, JSON.stringify({ start: runId, live: n }) + "\\n");
    try { await new Promise((r) => setTimeout(r, 1000)); return await orig.call(this, runId); }
    finally { live--; appendFileSync(process.env.HF_CAP_LOG, JSON.stringify({ end: runId }) + "\\n"); }
  };`;
const MAIN = join(here, "..", "server", "main.ts");
const EVENTS = 5;

const freePort = () => new Promise<number>((res, rej) => {
  const s = net.createServer().once("error", rej).listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); });
});

async function peak(cap: string | undefined): Promise<number> {
  const data = join(tmp(), "data");
  const dir = new TenantHost<never>({ root: data, factory: () => { throw new Error("not used"); } }).provision("acme");
  const seed = (dataDir: string, prefix: string) => {
    const app = createApp({ dataDir });
    const hook = app.createHook({ name: "flood", rate_per_min: 100000 });
    const saved = app.saveWorkflow({ id: "w", name: "log", trigger: { hook: hook.id }, steps: [{ id: "l", type: "log", message: "seen {{ event.body.i }}" }] });
    assert.equal(saved.ok, true, saved.errors.join("; "));
    app.db.close();
    return { path: prefix + hook.url, secret: hook.secret! };
  };
  const targets = [seed(data, ""), seed(dir, "/t/acme")];

  const log = join(data, "cap.log");
  const [ingressPort, adminPort] = [await freePort(), await freePort()];
  const env: NodeJS.ProcessEnv = { ...process.env, HF_CAP_LOG: log };
  delete env.ANTHROPIC_API_KEY; delete env.SANTO_PUBLIC_URL; delete env.SANTO_TENANT_MAX_CONCURRENT; delete env.SANTO_MAX_CONCURRENT_TOTAL;
  if (cap !== undefined) env.SANTO_MAX_CONCURRENT_TOTAL = cap;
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
      const body = JSON.stringify({ i }), to = targets[i % 2]!;
      // node:http with agent:false: a keep-alive fetch() socket outliving the test aborts libuv under --test-force-exit
      const rq = http.request({ host: "127.0.0.1", port: ingressPort, path: to.path, method: "POST", agent: false,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-santo-signature": sign(to.secret, body, Math.floor(Date.now() / 1000)) } }, (rs) => {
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

test("the total run cap holds across the default app and a tenant in the spawned server; unset, they run side by side", async () => {
  assert.equal(await peak("1"), 1);
  assert.ok((await peak(undefined)) > 1);
});

test("a total cap that is not a number stops the start", async () => {
  await assert.rejects(peak("ten"), /SANTO_MAX_CONCURRENT_TOTAL/);
});
