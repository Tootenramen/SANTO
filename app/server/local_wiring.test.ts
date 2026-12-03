// The app as `npm start` runs it reaches the local model servers: only when that server's token variable is set, each
// token only to its own server, and no token in anything the app prints or records. Fake servers and made-up tokens only.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { sign } from "./security/signature.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

async function fake() {
  const seen: { auth: string; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c)).on("end", () => {
      seen.push({ auth: String(req.headers.authorization ?? ""), body });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ model: "fake-model", choices: [{ finish_reason: "stop", message: { content: '{"severity":"medium"}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { seen, port: (server.address() as AddressInfo).port, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
const freePort = () => new Promise<number>((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)); }); });

/** A clean copy of the app whose Tools/ holds only the two model configs, pointing at the fake servers. */
async function runApp(configs: { labase: number; verde: number }, tokens: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "santo-local-"));
  for (const p of ["package.json", "server", "web", "packs", "templates"]) cpSync(join(ROOT, p), join(dir, p), { recursive: true });
  mkdirSync(join(dir, "Tools"));
  for (const [name, port] of Object.entries(configs)) writeFileSync(join(dir, "Tools", `santo_${name}.json`), JSON.stringify({ enabled: true, host: "127.0.0.1", port, model: "fake-model" }));
  const [ingressPort, adminPort] = [await freePort(), await freePort()];
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|SANTO|SANTO|OPENAI)_/i.test(k))), ...tokens };
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/main.ts", "--ingress-port", String(ingressPort), "--admin-port", String(adminPort)], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (c) => (out += c));
  child.stderr.on("data", (c) => (out += c));
  const exited = new Promise((r) => child.once("close", r));
  const until = async (done: () => boolean | Promise<boolean>) => { const end = Date.now() + 30_000; while (!(await done())) { if (Date.now() > end) assert.fail(`timed out:\n${out}`); await new Promise((r) => setTimeout(r, 50)); } };
  await until(() => /^AI /m.test(out));
  const token = readFileSync(join(dir, "data", "api.token"), "utf8").trim();
  const api = async (path: string, body?: unknown) => (await fetch(`http://127.0.0.1:${adminPort}${path}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>;
  /** Sends one event through a one-step ai workflow and returns the finished run. */
  async function triage() {
    const hook = await api("/api/hooks", { name: "h" });
    await api("/api/workflows", { id: "wf", name: "wf", trigger: { hook: hook.id }, steps: [{ id: "t", type: "ai", instruction: "triage", input: "{{ event.body }}" }] });
    const raw = JSON.stringify({ title: "local wiring probe" });
    const sent = await (await fetch(`http://127.0.0.1:${ingressPort}${hook.url}`, { method: "POST", headers: { "content-type": "application/json", "x-santo-signature": sign(hook.secret, raw, Math.floor(Date.now() / 1000)) }, body: raw })).json() as { runs: string[] };
    let run: any;
    await until(async () => { run = await api(`/api/runs/${sent.runs[0]}`); return run.status === "succeeded" || run.status === "failed"; });
    return { run, audit: JSON.stringify(await api("/api/audit?limit=200")) };
  }
  return { out: () => out, triage, stop: async () => { child.kill(); await exited; rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } };
}

test("with its token set, the shipped LABASE config is used: an event reaches that server with that token and no other", async () => {
  const labase = await fake(), verde = await fake();
  const app = await runApp({ labase: labase.port, verde: verde.port }, { SANTO_LABASE_TOKEN: "made-up-labase-111", SANTO_VERDE_TOKEN: "made-up-verde-222" });
  try {
    assert.match(app.out(), /^AI +router \(LABASE, then VERDE, then offline rules; workflow AI steps try VERDE first\)/m);
    const { run, audit } = await app.triage();
    assert.equal(run.status, "succeeded", JSON.stringify(run));
    assert.equal(verde.seen.length, 1, "with both on, a workflow's triage goes to VERDE");
    assert.equal(verde.seen[0]!.auth, "Bearer made-up-verde-222");
    assert.match(verde.seen[0]!.body, /local wiring probe/);
    assert.equal(labase.seen.length, 0);
    assert.match(JSON.stringify(run), /"provider\\?":\\?"verde/);
    for (const text of [app.out(), audit, JSON.stringify(run)]) assert.doesNotMatch(text, /made-up-(labase|verde)/);
  } finally { await app.stop(); await labase.close(); await verde.close(); }
});

test("LABASE alone still takes triage, with its own token", async () => {
  const labase = await fake(), verde = await fake();
  const app = await runApp({ labase: labase.port, verde: verde.port }, { SANTO_LABASE_TOKEN: "made-up-labase-111" });
  try {
    assert.match(app.out(), /^AI +router \(LABASE, then offline rules\)\r?$/m);
    assert.equal((await app.triage()).run.status, "succeeded");
    assert.equal(labase.seen[0]!.auth, "Bearer made-up-labase-111");
    assert.match(labase.seen[0]!.body, /local wiring probe/);
    assert.deepEqual([labase.seen.length, verde.seen.length], [1, 0]);
  } finally { await app.stop(); await labase.close(); await verde.close(); }
});

test("with no token variable, a shipped config reaches nobody: the offline analyst answers", async () => {
  const labase = await fake(), verde = await fake();
  const app = await runApp({ labase: labase.port, verde: verde.port }, {});
  try {
    assert.match(app.out(), /^AI +offline-heuristic\r?$/m);
    assert.equal((await app.triage()).run.status, "succeeded");
    assert.deepEqual([labase.seen.length, verde.seen.length], [0, 0]);
  } finally { await app.stop(); await labase.close(); await verde.close(); }
});
