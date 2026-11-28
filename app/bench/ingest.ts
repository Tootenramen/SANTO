// QA-2: ingest benchmark. Real HTTP against the real ingress (signed santo auth), real sqlite in a temp dir.
// Usage: node --disable-warning=ExperimentalWarning bench/ingest.ts [--n 2000] [--c 16] [--repeat 3] [--out <file.json>] [--commit <sha>]
// Prints a summary and writes the raw numbers as JSON (default Saved/bench/<stamp>.json). No claims without a number.
import http from "node:http";
import os from "node:os";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { execSync } from "node:child_process";
import { makeApp, startIngress } from "../tests/helpers.ts";
import { sign } from "../server/security/signature.ts";
import { evalExpr } from "../server/engine/expr.ts";

const arg = (k: string, d: number) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const N = arg("n", 2000), C = arg("c", 16), REPEAT = arg("repeat", 3);
const outIdx = process.argv.indexOf("--out");
// --sync normal: diagnostic only. Measures what fsync-per-commit costs; the product default (FULL in WAL) is untouched.
const syncIdx = process.argv.indexOf("--sync");
const SYNC = syncIdx > 0 ? process.argv[syncIdx + 1]!.toUpperCase() : "DEFAULT";
const root = join(import.meta.dirname, "..");
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const outFile = outIdx > 0 ? process.argv[outIdx + 1]! : join(root, "Saved", "bench", `ingest-${stamp}.json`);

export function pct(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i]!;
}
const stats = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return { n: s.length, p50: pct(s, 50), p95: pct(s, 95), p99: pct(s, 99), max: s[s.length - 1] ?? NaN }; };
const r2 = (x: number) => Math.round(x * 100) / 100;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; };

const WORKFLOWS: Record<string, (hook: string) => unknown | null> = {
  none: () => null,
  set_log: (hook) => ({ id: "b1", name: "bench set+log", trigger: { hook }, steps: [
    { id: "s", type: "set", vars: { user: "{{ event.body.user.email }}" } },
    { id: "l", type: "log", message: "seen {{ vars.user }}" },
  ] }),
  ai_case: (hook) => ({ id: "b2", name: "bench offline-ai triage + case", trigger: { hook }, steps: [
    { id: "triage", type: "ai", instruction: "Triage this security event. Reply as JSON with summary, severity, indicators.", input: "{{ event.body }}", expect_keys: ["severity", "summary"] },
    { id: "c", type: "case", title: "bench {{ event.body.rule }}", severity: "medium" },
  ] }),
};

type Sample = { status: number; ms: number; sentAt: number; eventId?: string };

async function scenario(name: string) {
  const app = makeApp();
  if (SYNC !== "DEFAULT") { if (!["OFF", "NORMAL", "FULL"].includes(SYNC)) throw new Error("--sync off|normal|full"); app.db.exec(`PRAGMA synchronous=${SYNC}`); }
  const ing = await startIngress(app);
  const agent = new http.Agent({ keepAlive: true, maxSockets: C });
  try {
    const hook = app.createHook({ name: `bench-${name}`, rate_per_min: 100_000 });
    const wf = WORKFLOWS[name]!(hook.id);
    if (wf) { const s = app.saveWorkflow(wf); if (!s.ok) throw new Error(`workflow invalid: ${s.errors.join("; ")}`); }
    const port = new URL(ing.url).port;
    const ts = Math.floor(Date.now() / 1000);
    // Bodies and signatures are precomputed so the client's HMAC cost is not counted as server latency.
    const reqs = Array.from({ length: N }, (_, i) => {
      const body = JSON.stringify({ rule: `R${i % 50}`, severity: "high", user: { email: `u${i}@corp.example` }, src_ip: `203.0.113.${i % 250}`, i });
      return { body, sig: sign(hook.secret!, body, ts) };
    });
    const send = (k: number): Promise<Sample> => new Promise((resolve, reject) => {
      const { body, sig } = reqs[k]!;
      const sentAt = Date.now(), t0 = performance.now();
      const rq = http.request({ host: "127.0.0.1", port, path: hook.url, method: "POST", agent,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), "x-santo-signature": sig } }, (res) => {
        let b = ""; res.setEncoding("utf8"); res.on("data", (c) => (b += c));
        res.on("end", () => { let eventId: string | undefined; try { eventId = JSON.parse(b).event_id; } catch { /* non-JSON error body */ } resolve({ status: res.statusCode ?? 0, ms: performance.now() - t0, sentAt, eventId }); });
      });
      rq.on("error", reject); rq.end(body);
    });
    // Warm-up (JIT, sqlite page cache), not counted.
    for (let i = 0; i < Math.min(50, N); i++) await send(i);
    await app.engine.idle();
    app.db.exec("DELETE FROM run_steps; DELETE FROM runs; DELETE FROM cases;");

    const samples: Sample[] = new Array(N);
    let next = 0;
    const tStart = performance.now();
    await Promise.all(Array.from({ length: C }, async () => { while (next < N) { const k = next++; samples[k] = await send(k); } }));
    const httpSec = (performance.now() - tStart) / 1000;
    await app.engine.idle();
    const drainSec = (performance.now() - tStart) / 1000;

    const bad = samples.filter((s) => s.status !== 202).length;
    const out: Record<string, unknown> = { scenario: name, n: N, concurrency: C, non_202: bad, http_seconds: r2(httpSec), events_per_sec: r2(N / httpSec), ack_ms: mapR(stats(samples.map((s) => s.ms))) };
    if (wf) {
      const rows = app.db.prepare("SELECT r.event_id, r.status, r.finished_at, s.started_at AS first_step FROM runs r JOIN run_steps s ON s.run_id=r.id AND s.idx=0").all() as { event_id: string; status: string; finished_at: number; first_step: number }[];
      const byEvent = new Map(rows.map((r) => [r.event_id, r]));
      const toFirst: number[] = [], toDone: number[] = [];
      let notOk = 0;
      for (const s of samples) {
        const r = s.eventId ? byEvent.get(s.eventId) : undefined;
        if (!r) { notOk++; continue; }
        if (r.status !== "succeeded") notOk++;
        toFirst.push(r.first_step - s.sentAt); toDone.push(r.finished_at - s.sentAt);
      }
      Object.assign(out, { runs: rows.length, runs_not_succeeded: notOk, drain_seconds: r2(drainSec), runs_per_sec: r2(rows.length / drainSec),
        first_step_ms: stats(toFirst), run_done_ms: stats(toDone) });
    }
    const tv = performance.now();
    const v = app.audit.verify();
    const verifySec = (performance.now() - tv) / 1000;
    Object.assign(out, { audit_entries: v.count, audit_ok: v.ok, audit_verify_ms: r2(verifySec * 1000), audit_verify_entries_per_sec: Math.round(v.count / verifySec) });
    return out;
  } finally { agent.destroy(); await ing.close(); app.db.close(); }
}

function mapR(o: Record<string, number>) { return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r2(v)])); }

function exprBench() {
  const scope = { event: { body: { user: { email: "A@x.io", tags: ["a", "b"] }, sev: "high", n: 5 } } };
  const src = "event.body.n >= 5 && lower(event.body.user.email) contains '@' && 'a' in event.body.user.tags";
  const iters = 100_000;
  for (let i = 0; i < 2000; i++) evalExpr(src, { scope, refs: new Set(), secretsOk: false });
  const t = performance.now();
  for (let i = 0; i < iters; i++) evalExpr(src, { scope, refs: new Set(), secretsOk: false });
  const sec = (performance.now() - t) / 1000;
  return { expr: src, iterations: iters, evals_per_sec: Math.round(iters / sec), us_per_eval: r2((sec * 1e6) / iters) };
}

function machine() {
  // From a git-archive export nested in the repo, rev-parse would report the OUTER checkout's HEAD: pass --commit there instead.
  const ci = process.argv.indexOf("--commit");
  let commit = ci > 0 ? process.argv[ci + 1]! : "?";
  if (ci < 0) try {
    const top = execSync("git rev-parse --show-toplevel", { cwd: root, encoding: "utf8" }).trim();
    if (resolve(top) === resolve(root)) commit = execSync("git rev-parse --short HEAD", { cwd: root, encoding: "utf8" }).trim();
  } catch { /* not a repo */ }
  return { node: process.version, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model.trim(), cores: os.cpus().length,
    mem_gb: Math.round(os.totalmem() / 2 ** 30), loadavg: os.loadavg().map(r2), commit, at: new Date().toISOString() };
}

const result: Record<string, unknown> = { machine: machine(), params: { n: N, concurrency: C, repeat: REPEAT, sqlite_synchronous: SYNC }, scenarios: {} as Record<string, unknown> };
for (const name of Object.keys(WORKFLOWS)) {
  const runs: Record<string, unknown>[] = [];
  for (let r = 0; r < REPEAT; r++) runs.push(await scenario(name));
  // Report the run with the median throughput, so one noisy repeat neither flatters nor sinks the number.
  const med = median(runs.map((x) => x.events_per_sec as number));
  const pick = runs.find((x) => x.events_per_sec === med)!;
  (result.scenarios as Record<string, unknown>)[name] = { median_run: pick, all_events_per_sec: runs.map((x) => x.events_per_sec) };
  const fs = pick.first_step_ms as ReturnType<typeof stats> | undefined;
  const ack = pick.ack_ms as ReturnType<typeof stats>;
  console.log(`${name.padEnd(8)} ${String(pick.events_per_sec).padStart(8)} ev/s  ack p50 ${ack.p50}ms p99 ${ack.p99}ms` +
    (fs ? `  first-step p50 ${fs.p50}ms p99 ${fs.p99}ms  runs ${pick.runs} (not ok ${pick.runs_not_succeeded})` : "") +
    `  non-202 ${pick.non_202}  audit ${pick.audit_entries} verify ${pick.audit_verify_ms}ms`);
}
result.expr = exprBench();
console.log(`expr     ${(result.expr as { evals_per_sec: number }).evals_per_sec} evals/s`);
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify(result, null, 2));
console.log(`wrote ${outFile}`);
