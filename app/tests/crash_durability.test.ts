import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createApp } from "../server/app.ts";
import { sign } from "../server/security/signature.ts";
import { tmp } from "./helpers.ts";

// QA-7: the durability promise behind `synchronous=FULL` (BACKLOG, FOR THE DIRECTOR): an event the listener acknowledged with
// 202 survives a hard kill (SIGKILL = TerminateProcess on Windows) in the middle of a flood, and the audit chain still verifies.
const here = import.meta.dirname;
const CHILD = `
  import { createApp } from ${JSON.stringify(pathToFileURL(join(here, "..", "server", "app.ts")).href)};
  import { startIngress } from ${JSON.stringify(pathToFileURL(join(here, "helpers.ts")).href)};
  const app = createApp({ dataDir: process.argv[1], allowPrivate: true });
  const hook = app.createHook({ name: "flood", rate_per_min: 100000 });
  app.saveWorkflow({ id: "w", name: "set+log", trigger: { hook: hook.id }, steps: [
    { id: "s", type: "set", vars: { u: "{{ event.body.i }}" } }, { id: "l", type: "log", message: "seen {{ vars.u }}" } ] });
  const ing = await startIngress(app);
  console.log(JSON.stringify({ port: ing.port, path: hook.url, secret: hook.secret }));`;

test("crash durability: every event acked 202 before a kill -9 mid-flood is in the store after restart; audit verifies", async () => {
  const data = join(tmp(), "data");
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", CHILD, data], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "";
  child.stderr.on("data", (c) => (err += c));
  const info = await new Promise<{ port: number; path: string; secret: string }>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`child did not start: ${err}`)), 15_000);
    child.stdout.on("data", (c) => { out += c; const line = out.split("\n").find((l) => l.startsWith("{")); if (line) { clearTimeout(t); res(JSON.parse(line)); } });
  });
  const exited = new Promise<void>((r) => child.once("exit", () => r()));

  const agent = new http.Agent({ keepAlive: true, maxSockets: 16 });
  const acked: string[] = [];
  let sent = 0, refused = 0, killed = false;
  const KILL_AFTER = 120, MAX = 2000;
  const one = (i: number) => new Promise<void>((settle) => {
    // the kill can cut a response mid-flight: settle on whichever of end/close/error comes first, exactly once
    let done = false;
    const resolve = () => { if (!done) { done = true; settle(); } };
    const body = JSON.stringify({ i, user: `u${i}@corp.example` });
    const rq = http.request({ host: "127.0.0.1", port: info.port, path: info.path, method: "POST", agent,
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-santo-signature": sign(info.secret, body, Math.floor(Date.now() / 1000)) } }, (res) => {
      let b = ""; res.setEncoding("utf8"); res.on("data", (c) => (b += c));
      res.on("end", () => {
        if (res.statusCode === 202) acked.push(JSON.parse(b).event_id);
        if (!killed && acked.length >= KILL_AFTER) { killed = true; child.kill("SIGKILL"); }
        resolve();
      });
      res.on("error", () => { refused++; resolve(); });
      res.on("close", resolve);
    });
    rq.on("error", () => { refused++; resolve(); });
    rq.end(body);
  });
  await Promise.all(Array.from({ length: 16 }, async () => { while (!killed && sent < MAX) await one(sent++); }));
  agent.destroy();
  await exited;
  assert.ok(killed, `the flood never reached ${KILL_AFTER} acks (sent ${sent}, cut off ${refused})`);

  const app = createApp({ dataDir: data, allowPrivate: true });
  try {
    const stored = new Set((app.db.prepare("SELECT id FROM events").all() as { id: string }[]).map((r) => r.id));
    const lost = acked.filter((id) => !stored.has(id));
    assert.deepEqual(lost, [], `${lost.length} of ${acked.length} acknowledged events were lost by the crash`);
    // the run is inserted before the 202 is sent, so an acknowledged event must also have its run
    const withRun = new Set((app.db.prepare("SELECT event_id FROM runs").all() as { event_id: string }[]).map((r) => r.event_id));
    const orphaned = acked.filter((id) => !withRun.has(id));
    assert.deepEqual(orphaned, [], `${orphaned.length} acknowledged events lost their run`);
    const v = app.audit.verify();
    assert.ok(v.ok, `audit chain broken after crash at seq ${v.brokenAt}: ${v.reason}`);
    app.engine.recover();
    await app.engine.idle();
    const notDone = app.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE status NOT IN ('succeeded')").get() as { n: number };
    assert.equal(notDone.n, 0, "every run recovered to completion after restart");
    assert.ok(app.audit.verify().ok, "audit chain still verifies after recovery");
  } finally { app.db.close(); }
});
