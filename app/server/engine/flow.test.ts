// CORE-3 proof: every control-flow construct with its hard limit (foreach, parallel, wait, retry, dead-letter, deadline).
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { createApp } from "../app.ts";
import { makeApp, listen, tmp } from "../../tests/helpers.ts";
import { LIMITS } from "./engine.ts";
import type { AIProvider } from "../ai/provider.ts";

type App = ReturnType<typeof makeApp>;
const ingest = (app: App, hookId: string, body: unknown = {}) =>
  app.ingress.ingest(app.ingress.hook(hookId)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }).runs[0]!;
const runOf = (app: App, rid: string) => ({ ...(app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null }) });
const outOf = (app: App, rid: string, step: string) => JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id=?").get(rid, step) as { output_json: string }).output_json);
function setup(o: Parameters<typeof makeApp>[0] = {}) { const app = makeApp(o); const hook = app.createHook({ name: "h", auth: "none" }); return { app, hook: hook.id }; }

test("pinned limits", () => {
  assert.deepEqual(LIMITS, { foreachMaxItems: 1000, foreachDefaultItems: 100, foreachConcurrency: 10, parallelBranches: 10, waitMaxSeconds: 604800, callDepth: 5 });
});

test("foreach: runs a step per item, caps items and concurrency, keeps taint of the list", async () => {
  const { app, hook } = setup();
  const save = (id: string, steps: unknown[]) => app.saveWorkflow({ id, name: id, trigger: { hook, when: `event.body.wf == '${id}'` }, steps });
  assert.deepEqual(save("each", [{ id: "loop", type: "foreach", items: "{{ event.body.ips }}", max_items: 3, do: { type: "log", message: "ip {{ index }}={{ item }}" } }]).errors, []);
  const ok = ingest(app, hook, { wf: "each", ips: ["10.0.0.1", "10.0.0.2", "10.0.0.3"] });
  const over = ingest(app, hook, { wf: "each", ips: ["a", "b", "c", "d"] });
  const notArray = ingest(app, hook, { wf: "each", ips: "a" });
  await app.engine.idle();
  assert.deepEqual(outOf(app, ok, "loop"), { count: 3, items: [{ message: "ip 0=10.0.0.1" }, { message: "ip 1=10.0.0.2" }, { message: "ip 2=10.0.0.3" }] });
  assert.match(runOf(app, over).error!, /foreach_limit: 4 items exceeds max_items 3/);
  assert.match(runOf(app, notArray).error!, /items must resolve to an array/);

  assert.match(save("x1", [{ id: "l", type: "foreach", items: "{{ event.body }}", max_items: 5000, do: { type: "log", message: "x" } }]).errors.join(), /max_items must be 1..1000/);
  assert.match(save("x2", [{ id: "l", type: "foreach", items: "{{ event.body }}", concurrency: 50, do: { type: "log", message: "x" } }]).errors.join(), /concurrency must be 1..10/);
  assert.match(save("x3", [{ id: "l", type: "foreach", items: "{{ event.body }}", do: { type: "approval", message: "x" } }]).errors.join(), /inside foreach\/parallel/);
  assert.match(save("x4", [{ id: "l", type: "foreach", items: "{{ event.body }}", do: { type: "foreach", items: "x", do: { type: "log", message: "x" } } }]).errors.join(), /inside foreach\/parallel/, "no nesting");
});

test("foreach over AI output: each item is tainted, so http per item needs approval", async () => {
  const ai: AIProvider = { name: "x", async complete() { return { text: '{"hosts":["h1","h2"]}', model: "m", provider: "x" }; } };
  const sent: string[] = [];
  const { app, hook } = setup({ ai, fetcher: (async (u: string) => { sent.push(u); return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; }) as never });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [
    { id: "t", type: "ai", instruction: "x", input: "{{ event.body }}" },
    { id: "loop", type: "foreach", items: "{{ steps.t.output.json.hosts }}", do: { type: "http", url: "https://example.org/isolate/{{ item }}" } },
  ] });
  const rid = ingest(app, hook);
  await app.engine.idle();
  assert.match(runOf(app, rid).error!, /item 0: tainted_input_requires_approval/);
  assert.equal(sent.length, 0);
});

test("foreach concurrency is bounded and parallel branches run together", async () => {
  let live = 0, peak = 0;
  const ai: AIProvider = { name: "slow", async complete() { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 20)); live--; return { text: '{"a":1}', model: "m", provider: "slow" }; } };
  const { app, hook } = setup({ ai });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook, when: "event.body.wf == 'f'" }, steps: [{ id: "loop", type: "foreach", items: "{{ event.body.xs }}", concurrency: 3, do: { type: "ai", instruction: "x", input: "{{ item }}" } }] });
  const f = ingest(app, hook, { wf: "f", xs: [1, 2, 3, 4, 5, 6, 7] });
  await app.engine.idle();
  assert.equal(runOf(app, f).status, "succeeded");
  assert.equal(peak, 3, "never more than `concurrency` items at once");

  peak = 0;
  app.saveWorkflow({ id: "p", name: "p", trigger: { hook, when: "event.body.wf == 'p'" }, steps: [
    { id: "par", type: "parallel", branches: [{ id: "b1", type: "ai", instruction: "1" }, { id: "b2", type: "ai", instruction: "2" }, { id: "b3", type: "log", message: "x", when: "1 == 2" }] },
    { id: "after", type: "log", message: "{{ steps.b1.status }}/{{ steps.b2.output.provider }}/{{ steps.b3.status }}" },
  ] });
  const p = ingest(app, hook, { wf: "p" });
  await app.engine.idle();
  assert.equal(runOf(app, p).status, "succeeded");
  assert.equal(peak, 2, "both ai branches were in flight together");
  assert.deepEqual(outOf(app, p, "par"), { b1: "succeeded", b2: "succeeded", b3: "skipped" });
  assert.equal(outOf(app, p, "after").message, "succeeded/slow/skipped");

  const eleven = Array.from({ length: 11 }, (_, i) => ({ id: `b${i}`, type: "log", message: "x" }));
  assert.match(app.saveWorkflow({ id: "q", name: "q", trigger: { hook }, steps: [{ id: "par", type: "parallel", branches: eleven }] }).errors.join(), /branches must be 1..10/);
  assert.match(app.saveWorkflow({ id: "q", name: "q", trigger: { hook }, steps: [{ id: "par", type: "parallel", branches: [{ id: "par", type: "log", message: "x" }] }] }).errors.join(), /duplicate "par"/);
});

test("parallel: a failing branch fails the step (after every branch settles) unless it continues on error", async () => {
  const { app, hook } = setup({ fetcher: (async () => ({ status: 500, headers: {}, body: Buffer.from("no"), truncated: false })) as never });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [{ id: "par", type: "parallel", branches: [{ id: "a", type: "log", message: "ok" }, { id: "b", type: "http", url: "https://example.org/x" }] }] });
  const rid = ingest(app, hook);
  await app.engine.idle();
  assert.match(runOf(app, rid).error!, /^par: b: http 500/);
});

test("wait: parks durably, resumes on tick after the deadline, survives a restart; capped at 7 days", async () => {
  let clock = 1_800_000_000_000;
  const d = tmp(); const packs = join(d, "packs"); mkdirSync(packs);
  const a1 = createApp({ dataDir: join(d, "data"), packsDir: packs, now: () => clock, allowPrivate: true });
  const h = a1.createHook({ name: "h", auth: "none" });
  assert.match(a1.saveWorkflow({ id: "long", name: "l", trigger: { hook: h.id }, steps: [{ id: "w", type: "wait", seconds: 8 * 24 * 3600 }] }).errors.join(), /seconds must be 0..604800/);
  a1.saveWorkflow({ id: "w", name: "w", trigger: { hook: h.id }, steps: [{ id: "one", type: "log", message: "before" }, { id: "nap", type: "wait", seconds: 3600 }, { id: "two", type: "log", message: "after" }] });
  const rid = ingest(a1 as never, h.id);
  await a1.engine.idle();
  assert.equal(runOf(a1 as never, rid).status, "waiting_timer");
  clock += 3599_000;
  assert.deepEqual(a1.engine.tick(), [], "not yet due");
  a1.db.close(); // "restart"

  const a2 = createApp({ dataDir: join(d, "data"), packsDir: packs, now: () => clock, allowPrivate: true });
  assert.deepEqual(a2.engine.recover(), { resumed: [], interrupted: [] }, "a parked run is not resumed by recovery");
  clock += 1_000;
  assert.deepEqual(a2.engine.tick(), [rid]);
  await a2.engine.idle();
  assert.equal(runOf(a2 as never, rid).status, "succeeded");
  assert.deepEqual((a2.db.prepare("SELECT step_id, status FROM run_steps WHERE run_id=? ORDER BY idx").all(rid) as { step_id: string; status: string }[]).map((r) => `${r.step_id}:${r.status}`), ["one:succeeded", "nap:succeeded", "two:succeeded"]);
  assert.equal(a2.audit.verify().ok, true);
});

test("retry: 5xx retried with capped, jittered backoff; 4xx and policy refusals are final; attempts audited", async () => {
  let n = 0;
  const target = await listen((req, res) => { n++; res.writeHead(req.url === "/flaky" && n < 3 ? 503 : req.url === "/missing" ? 404 : 200); res.end("{}"); });
  try {
    const slept: number[] = [];
    const { app, hook } = setup({ sleep: async (ms) => { slept.push(ms); }, rand: () => 0.5 });
    const save = (id: string, url: string, retry: unknown) => assert.deepEqual(app.saveWorkflow({ id, name: id, trigger: { hook, when: `event.body.wf == '${id}'` }, steps: [{ id: "s", type: "http", url, retry }] }).errors, []);
    save("flaky", `${target.url}/flaky`, { max_attempts: 4, backoff_ms: 500 });
    const f = ingest(app, hook, { wf: "flaky" });
    await app.engine.idle();
    assert.equal(runOf(app, f).status, "succeeded");
    assert.equal(n, 3, "two 503s, then 200");
    assert.deepEqual(slept, [250, 500], "full jitter (rand 0.5) over 500, 1000");

    n = 0; slept.length = 0;
    save("missing", `${target.url}/missing`, { max_attempts: 5 });
    const m = ingest(app, hook, { wf: "missing" });
    await app.engine.idle();
    assert.equal(runOf(app, m).error, "s: http 404");
    assert.equal(n, 1, "4xx is never retried");

    n = 0;
    save("cap", `${target.url}/flaky`, { max_attempts: 2, backoff_ms: 10 });
    const c = ingest(app, hook, { wf: "cap" });
    await app.engine.idle();
    assert.equal(runOf(app, c).error, "s: http 503");
    assert.equal(n, 2, "max_attempts is a hard stop");
    assert.match(app.saveWorkflow({ id: "z", name: "z", trigger: { hook }, steps: [{ id: "s", type: "log", message: "x", retry: {} }] }).errors.join(), /only http and action steps retry/);
    assert.ok((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='step.retry'").get() as { n: number }).n >= 3);
  } finally { await target.close(); }
});

test("dead-letter: failed runs are queued for an operator; requeue runs the same event once", async () => {
  let fail = true;
  const { app, hook } = setup({ fetcher: (async () => ({ status: fail ? 500 : 200, headers: {}, body: Buffer.from("{}"), truncated: false })) as never });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [{ id: "s", type: "http", url: "https://example.org/x" }] });
  const rid = ingest(app, hook, { n: 7 });
  await app.engine.idle();
  const dl = app.engine.deadLetters();
  assert.equal(dl.length, 1);
  assert.equal(dl[0]!.run_id, rid);
  assert.equal(dl[0]!.error, "s: http 500");
  fail = false;
  const r = app.engine.requeue(rid, "alice");
  assert.equal(r.ok, true);
  await app.engine.idle();
  assert.equal(runOf(app, r.run!).status, "succeeded");
  assert.equal(runOf(app, rid).status, "failed", "the original stays failed, for the record");
  assert.match(app.engine.requeue(rid, "alice").error!, /already requeued/);
  assert.equal(app.engine.requeue("run_nope", "alice").ok, false);
});

test("deadline counts active time only: an approval given 10 minutes later still resumes", async () => {
  let clock = 1_800_000_000_000;
  const { app, hook } = setup({ now: () => clock });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [{ id: "ask", type: "approval", message: "ok?" }, { id: "after", type: "log", message: "done" }] });
  const rid = ingest(app, hook);
  await app.engine.idle();
  clock += 10 * 60_000;
  app.engine.decide((app.db.prepare("SELECT id FROM approvals").get() as { id: string }).id, "approved", "alice");
  await app.engine.idle();
  assert.equal(runOf(app, rid).status, "succeeded");
});
