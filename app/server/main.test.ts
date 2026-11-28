// APP-1: the app starts with ONE command on a clean checkout. The copy below holds only what the app needs to run (no
// Tools/, no node_modules, no data), and the command is the one in package.json, so `npm start` cannot drift from this.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import { DatabaseSync } from "node:sqlite";
import type { AddressInfo } from "node:net";
import { sign } from "./security/signature.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function cleanCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), "santo-clean-"));
  for (const p of ["package.json", "server", "web", "packs", "templates"]) {
    cpSync(join(ROOT, p), join(dir, p), { recursive: true, filter: (s) => !/[\\/]node_modules([\\/]|$)/.test(s) });
  }
  return dir;
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)); });
  });
}

/** `npm start` without npm in between, so the test can stop the process it started. */
function start(dir: string, args: string[]): { child: ChildProcess; out: () => string; exited: Promise<number | null> } {
  const script = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { scripts: { start: string } }).scripts.start;
  const [cmd, ...rest] = script.split(" ");
  assert.equal(cmd, "node", "npm start runs node directly: no build step, no wrapper script");
  // Nothing from this machine's setup: no provider key, no LABASE config, no TLS.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|SANTO|SANTO|OPENAI)_/i.test(k)));
  const child = spawn(process.execPath, [...rest, ...args], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  child.stdout!.on("data", (c) => (text += c));
  child.stderr!.on("data", (c) => (text += c));
  const exited = new Promise<number | null>((r) => child.once("close", (code) => r(code)));
  return { child, out: () => text, exited };
}

async function until(done: () => boolean, what: () => string, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) assert.fail(what());
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Runs a second instance with these arguments and returns its exit code and output. */
async function startAndExit(dir: string, args: string[]): Promise<{ code: number | null | "still running"; out: string }> {
  const again = start(dir, args);
  let timer: NodeJS.Timeout | undefined;
  const code = await Promise.race([again.exited, new Promise<"still running">((r) => { timer = setTimeout(() => r("still running"), 20_000); })]);
  clearTimeout(timer);
  if (code === "still running") { again.child.kill(); await again.exited; }
  return { code, out: again.out() };
}

test("clean copy: one command starts the app; an event sent to the listener is readable in the API", async () => {
  const dir = cleanCopy();
  const [ingressPort, adminPort, spare] = [await freePort(), await freePort(), await freePort()];
  const app = start(dir, ["--ingress-port", String(ingressPort), "--admin-port", String(adminPort)]);
  let db: DatabaseSync | undefined;
  try {
    await until(() => /^ingress /m.test(app.out()) && /^AI /m.test(app.out()), () => `the app did not come up:\n${app.out()}`);
    assert.ok(!existsSync(join(dir, "Tools")), "the copy has no Tools/");
    assert.match(app.out(), /^AI +offline/m, "with no key and no config the analyst is the offline one");
    const token = readFileSync(join(dir, "data", "api.token"), "utf8").trim();
    const admin = `http://127.0.0.1:${adminPort}`;
    const api = async (path: string, body?: unknown) => {
      const r = await fetch(`${admin}${path}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: await r.json() as any };
    };

    const page = await fetch(`${admin}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<html/i, "the console is served by the same command");

    const hook = await api("/api/hooks", { name: "first" });
    assert.equal(hook.status, 201);
    const raw = JSON.stringify({ title: "smoke alert", severity: "low" });
    const sent = await fetch(`http://127.0.0.1:${ingressPort}${hook.json.url}`, { method: "POST", headers: { "content-type": "application/json", "x-santo-signature": sign(hook.json.secret, raw, Math.floor(Date.now() / 1000)) }, body: raw });
    assert.equal(sent.status, 202);
    const { event_id } = await sent.json() as { event_id: string };

    const list = await api("/api/events");
    assert.deepEqual(list.json.map((e: { id: string }) => e.id), [event_id]);
    const one = await api(`/api/events/${event_id}`);
    assert.equal(one.json.raw_text, raw, "stored exactly as sent");
    assert.equal((await api("/api/health")).json.audit, true);

    // A run the live instance is in the middle of. Recovery in a second process would fail it ("interrupted") or run it twice.
    db = new DatabaseSync(join(dir, "data", "santo.db"));
    db.exec("PRAGMA busy_timeout=5000");
    db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,cursor,ctx_json,created_at) VALUES('run_live','wf',1,?,'running',0,'{}',?)").run(event_id, Date.now());
    db.prepare("INSERT INTO run_steps(run_id,idx,step_id,type,status,started_at) VALUES('run_live',0,'send','http','running',?)").run(Date.now());
    const statusOf = (table: string, key: string) => (db!.prepare(`SELECT status FROM ${table} WHERE ${key}='run_live'`).get() as { status: string }).status;

    // The same data is refused even on free ports: nothing about the live instance's runs may change.
    const twin = await startAndExit(dir, ["--ingress-port", String(spare), "--admin-port", String(await freePort())]);
    assert.equal(twin.code, 1, twin.out);
    assert.match(twin.out, /SANTO could not start: another SANTO is already running on the data in /);
    assert.doesNotMatch(twin.out, /recovery|^\s+at /m);
    assert.equal(statusOf("runs", "id"), "running");

    // A taken port (here by an app on other data) says why in one line and exits 1, for either listener; no stack trace
    // and no half-started server.
    for (const [args, taken] of [
      [["--ingress-port", String(ingressPort), "--admin-port", String(spare)], ingressPort],
      [["--ingress-port", String(spare), "--admin-port", String(adminPort)], adminPort],
    ] as const) {
      const r = await startAndExit(dir, [...args, "--data", "other-data"]);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, new RegExp(`SANTO could not start: 127\\.0\\.0\\.1:${taken} is already in use`));
      assert.doesNotMatch(r.out, /^\s+at /m, "no stack trace");
      assert.equal(statusOf("runs", "id"), "running", "a start that fails leaves the live instance's runs alone");
      assert.equal(statusOf("run_steps", "run_id"), "running");
    }
    db.close();
    db = undefined;

    // A real restart does recover it, once the ports are this process's own: the http step is not retried (at-most-once).
    app.child.kill();
    await app.exited;
    const next = start(dir, ["--ingress-port", String(ingressPort), "--admin-port", String(adminPort)]);
    try {
      await until(() => /^AI /m.test(next.out()), () => `the restart did not come up:\n${next.out()}`);
      assert.match(next.out(), /failed 1 interrupted mid-side-effect/);
      assert.equal((await api("/api/events")).status, 200, "ready means serving, not 503");
    } finally {
      next.child.kill();
      await next.exited;
    }
  } finally {
    db?.close();
    app.child.kill();
    await app.exited;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
