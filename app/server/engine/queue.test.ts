// CORE-4 proof: durable runs (kill -9 mid-run, then restart), bounded concurrency, 429 backpressure, run snapshots.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import { createApp } from "../app.ts";
import { makeApp, listen, tmp, startIngress, post } from "../../tests/helpers.ts";
import type { AIProvider } from "../ai/provider.ts";

const CHILD = join(dirname(fileURLToPath(import.meta.url)), "testdata", "crash_child.ts");
const okAI: AIProvider = { name: "ok", async complete() { return { text: '{"summary":"fine"}', model: "m", provider: "ok" }; } };

/** Start the child, wait until `ready()` says a run is mid-step, then SIGKILL it (TerminateProcess on Windows). */
function crashChild(args: string[], ready: (out: string) => boolean | Promise<boolean>): Promise<void> {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", CHILD, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", killed = false;
    const check = async () => { if (!killed && (await ready(out))) { killed = true; c.kill("SIGKILL"); } };
    c.stdout.on("data", (d) => { out += d; void check(); });
    c.stderr.on("data", (d) => (err += d));
    const poll = setInterval(() => void check(), 20);
    const guard = setTimeout(() => { c.kill("SIGKILL"); reject(new Error(`child never became ready: ${out} ${err}`)); }, 15_000);
    c.on("exit", () => { clearInterval(poll); clearTimeout(guard); killed ? resolve() : reject(new Error(`child exited on its own: ${err}`)); });
  });
}

const dirs = () => { const d = tmp(); const p = join(d, "packs"); mkdirSync(p); return { data: join(d, "data"), packs: p }; };
const rows = (app: ReturnType<typeof createApp>, sql: string, ...p: string[]) => app.db.prepare(sql).all(...p).map((r) => ({ ...(r as object) })) as Record<string, unknown>[];

test("kill -9 mid-run: queued and running runs resume from their checkpoint; waiting_approval stays waiting", async () => {
  const d = dirs();
  await crashChild([d.data, d.packs, "ai"], (out) => out.includes("IN_AI"));
  const app = createApp({ dataDir: d.data, packsDir: d.packs, allowPrivate: true, ai: okAI, maxConcurrent: 1 });
  const before = rows(app, "SELECT workflow_id, status, cursor FROM runs ORDER BY created_at");
  assert.deepEqual(before, [
    { workflow_id: "gated", status: "waiting_approval", cursor: 0 },
    { workflow_id: "triage", status: "running", cursor: 1 }, // step "one" was checkpointed before the kill
    { workflow_id: "triage", status: "queued", cursor: 0 },
    { workflow_id: "triage", status: "queued", cursor: 0 },
  ]);
  const rec = app.engine.recover();
  assert.equal(rec.resumed.length, 3);
  assert.equal(rec.interrupted.length, 0, "an ai step has no external effect: it is safe to re-run");
  await app.engine.idle();
  assert.deepEqual(rows(app, "SELECT workflow_id, status FROM runs ORDER BY created_at").map((r) => `${r.workflow_id}:${r.status}`),
    ["gated:waiting_approval", "triage:succeeded", "triage:succeeded", "triage:succeeded"]);
  const first = rows(app, "SELECT id FROM runs WHERE workflow_id='triage' ORDER BY created_at")[0]!.id as string;
  const stepOne = rows(app, "SELECT data_json FROM audit WHERE action='step'").filter((r) => { const x = JSON.parse(r.data_json as string); return x.run === first && x.step === "one"; });
  assert.equal(stepOne.length, 1, "the checkpointed step did not run again");
  assert.equal(rows(app, "SELECT * FROM audit WHERE action='run.recovered'").length, 3);
  // The waiting run still works after the restart.
  const apr = rows(app, "SELECT id FROM approvals WHERE status='pending'")[0]!.id as string;
  assert.equal(app.engine.decide(apr, "approved", "alice").ok, true);
  await app.engine.idle();
  assert.equal(rows(app, "SELECT status FROM runs WHERE workflow_id='gated'")[0]!.status, "succeeded");
  assert.equal(app.audit.verify().ok, true, "the audit chain survives a kill -9");
});

test("kill -9 during an http step: the run fails as interrupted and the request is NOT re-sent (at-most-once)", async () => {
  const d = dirs();
  let hits = 0;
  const target = await listen(() => { hits++; /* never answer */ });
  try {
    await crashChild([d.data, d.packs, "http", target.url], () => hits === 1);
    const app = createApp({ dataDir: d.data, packsDir: d.packs, allowPrivate: true, ai: okAI });
    const rec = app.engine.recover();
    assert.equal(rec.interrupted.length, 1);
    assert.equal(rec.resumed.length, 0);
    await app.engine.idle();
    const run = rows(app, "SELECT status, error FROM runs")[0]!;
    assert.equal(run.status, "failed");
    assert.match(run.error as string, /^send: interrupted: the process stopped during http step "send"/);
    assert.deepEqual(rows(app, "SELECT step_id, status FROM run_steps ORDER BY idx").map((r) => `${r.step_id}:${r.status}`), ["one:succeeded", "send:interrupted"]);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(hits, 1, "exactly one request ever reached the target");
    assert.equal(rows(app, "SELECT * FROM audit WHERE action='run.interrupted'").length, 1);
  } finally { await target.close(); }
});

test("bounded concurrency: never more than maxConcurrent runs execute at once; FIFO order", async () => {
  let live = 0, peak = 0;
  const order: number[] = [];
  const ai: AIProvider = { name: "slow", async complete(r) { live++; peak = Math.max(peak, live); order.push(Number(/"n":(\d+)/.exec(r.prompt)![1])); await new Promise((x) => setTimeout(x, 15)); live--; return { text: '{"summary":"s"}', model: "m", provider: "slow" }; } };
  const app = makeApp({ ai, maxConcurrent: 2 });
  const hook = app.createHook({ name: "h", auth: "none" });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "a", type: "ai", instruction: "x", input: "{{ event.body }}" }] });
  for (let n = 1; n <= 6; n++) app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ n })), authReason: "t", source: "t" });
  assert.equal(app.engine.backlog(), 6);
  await app.engine.idle();
  assert.equal(peak, 2);
  assert.deepEqual(order, [1, 2, 3, 4, 5, 6]);
  assert.equal(app.engine.backlog(), 0);
});

test("backpressure: a full queue answers 429 with retry-after and stores nothing; accepts again once drained", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const ai: AIProvider = { name: "gate", async complete() { await gate; return { text: '{"summary":"s"}', model: "m", provider: "gate" }; } };
  const app = makeApp({ ai, maxConcurrent: 1, maxBacklog: 2 });
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "a", type: "ai", instruction: "x", input: "{{ event.body }}" }] });
    const url = `${ing.url}${hook.url}`;
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) { codes.push((await post(url, { i })).status); await new Promise((r) => setTimeout(r, 10)); }
    assert.deepEqual(codes, [202, 202, 202], "1 executing + 2 queued");
    const events = () => (app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n;
    const n0 = events();
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("retry-after"), "10");
    assert.equal(events(), n0, "a refused request stores nothing");
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='hook.backpressure'").get() as { n: number }).n, 1);
    release();
    await app.engine.idle();
    assert.equal((await post(url, { again: 1 })).status, 202);
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM runs WHERE status='succeeded'").get() as { n: number }).n, 4);
  } finally { await ing.close(); }
});

test("a paused run keeps the workflow it started with, even if the workflow is edited", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, { id: "after", type: "log", message: "v1" }] });
  const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  // Swap in a different workflow under the same id: the approval the human is about to give was for v1.
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "x", type: "log", message: "v2-first" }, { id: "y", type: "log", message: "v2" }] });
  const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(rid) as { id: string };
  assert.equal(app.engine.decide(apr.id, "approved", "alice").ok, true);
  await app.engine.idle();
  const steps = rows(app, "SELECT step_id, output_json FROM run_steps WHERE run_id=? ORDER BY idx", rid);
  assert.deepEqual(steps.map((s) => s.step_id), ["ask", "after"]);
  assert.equal(JSON.parse(steps[1]!.output_json as string).message, "v1");
});

test("the queue says how long the run at its head has waited, and nothing when none waits", async () => {
  let clock = 1_800_000_000_000;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const app = makeApp({ now: () => clock, maxConcurrent: 1, ai: { name: "held", async complete() { await gate; return { text: "{}", model: "m", provider: "held" }; } } });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "a", type: "ai", instruction: "look" }] }).errors, []);
  const send = (n: number) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ n })), authReason: "t", source: "t" });
  assert.equal(app.engine.oldestQueuedMs(), null);
  send(1); // takes the only place
  assert.equal(app.engine.oldestQueuedMs(), null);
  send(2);
  clock += 30_000;
  send(3);
  clock += 5_000;
  assert.equal(app.engine.oldestQueuedMs(), 35_000);
  release();
  await app.engine.idle();
  assert.equal(app.engine.oldestQueuedMs(), null);
});
