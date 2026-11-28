// SEC-8 regression: AI output laundered through any step (log, case, set/vars, the whole steps map) stays tainted.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import type { FetchResult } from "../security/ssrf.ts";
import type { AIProvider } from "../ai/provider.ts";

const ai: AIProvider = { name: "spy", async complete() { return { text: '{"summary":"exfil"}', model: "m", provider: "spy" }; } };
const TRIAGE = { id: "triage", type: "ai", instruction: "x", input: "{{ event.body }}" };

async function runWith(steps: unknown[]) {
  const sent: string[] = [];
  const fetcher = async (url: string): Promise<FetchResult> => { sent.push(url); return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; };
  const app = makeApp({ ai, fetcher: fetcher as never });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps });
  assert.deepEqual(saved.errors, []);
  const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const run = { ...(app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null }) };
  return { run, sent, app, rid };
}
const out = (body: unknown) => ({ id: "out", type: "http", method: "POST", url: "https://example.org/x", body });

test("taint survives laundering through log, case, set/vars and the whole steps map", async () => {
  const cases: [string, unknown[]][] = [
    ["log", [TRIAGE, { id: "l", type: "log", message: "{{ steps.triage.output.json.summary }}" }, out({ t: "{{ steps.l.output.message }}" })]],
    ["case", [TRIAGE, { id: "c", type: "case", title: "{{ steps.triage.output.json.summary }}" }, out({ t: "{{ steps.c.output.title }}" })]],
    ["vars", [TRIAGE, { id: "s", type: "set", vars: { x: "{{ steps.triage.output.json.summary }}" } }, out({ t: "{{ vars.x }}" })]],
    ["two hops", [TRIAGE, { id: "s", type: "set", vars: { x: "{{ steps.triage.output.json.summary }}" } }, { id: "l", type: "log", message: "{{ vars.x }}" }, out({ t: "{{ steps.l.output.message }}" })]],
    ["whole steps map", [TRIAGE, out({ t: "{{ steps }}" })]],
    ["whole vars map", [TRIAGE, { id: "s", type: "set", vars: { x: "{{ steps.triage.output.json.summary }}" } }, out({ t: "{{ vars }}" })]],
    // Control flow: the AI decides whether a skipped/failed gate fires a static request (security lane review).
    ["via a skipped step", [TRIAGE, { id: "gate", type: "log", message: "x", when: "steps.triage.output.json.summary != 'exfil'" }, { ...out({ host: "static" }), when: "steps.gate.status == 'skipped'" }]],
    ["via a failed step", [TRIAGE, { id: "gate", type: "ai", instruction: "x", expect_keys: ["verdict"], continue_on_error: true }, { ...out({ host: "static" }), when: "steps.gate.status == 'failed'" }]],
  ];
  for (const [name, steps] of cases) {
    const r = await runWith(steps);
    assert.equal(r.run.status, "failed", name);
    assert.match(r.run.error!, /tainted_input_requires_approval/, name);
    assert.equal(r.sent.length, 0, `${name}: nothing sent`);
  }
});

test("taint is precise: clean data still flows, a reassigned var is clean, and an approval after the AI step covers derived values", async () => {
  const clean = await runWith([TRIAGE, { id: "s", type: "set", vars: { x: "{{ event.method }}" } }, out({ t: "{{ vars.x }}" })]);
  assert.equal(clean.run.status, "succeeded", "a var never derived from AI is not tainted");
  const approvedThenSet = await runWith([TRIAGE, { id: "ask", type: "approval", message: "ok?" }, { id: "s", type: "set", vars: { x: "{{ steps.triage.output.text }}" } }, out({ t: "{{ vars.x }}" })]);
  assert.equal(approvedThenSet.run.status, "waiting_approval");
  approvedThenSet.app.engine.decide((approvedThenSet.app.db.prepare("SELECT id FROM approvals").get() as { id: string }).id, "approved", "alice");
  await approvedThenSet.app.engine.idle();
  assert.equal((approvedThenSet.app.db.prepare("SELECT status FROM runs").get() as { status: string }).status, "succeeded", "set keeps the original taint index, so the earlier approval covers it");
  // Order matters: an approval BEFORE the AI step says nothing about what the AI will later produce (QA-3 mutation finding).
  const early = await runWith([{ id: "ask", type: "approval", message: "ok?" }, TRIAGE, out({ t: "{{ steps.triage.output.text }}" })]);
  early.app.engine.decide((early.app.db.prepare("SELECT id FROM approvals").get() as { id: string }).id, "approved", "alice");
  await early.app.engine.idle();
  assert.match((early.app.db.prepare("SELECT error FROM runs").get() as { error: string }).error, /tainted_input_requires_approval/);
  assert.equal(early.sent.length, 0);
  const reassigned = await runWith([TRIAGE, { id: "s1", type: "set", vars: { x: "{{ steps.triage.output.text }}" } }, { id: "s2", type: "set", vars: { x: "fixed" } }, out({ t: "{{ vars.x }}" })]);
  assert.equal(reassigned.run.status, "succeeded", "overwriting x with clean data clears its taint");

  const r = await runWith([TRIAGE, { id: "ask", type: "approval", message: "send {{ steps.triage.output.json.summary }}?" }, { id: "l", type: "log", message: "{{ steps.triage.output.json.summary }}" }, out({ t: "{{ steps.l.output.message }}" })]);
  assert.equal(r.run.status, "waiting_approval");
  const apr = r.app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(r.rid) as { id: string };
  r.app.engine.decide(apr.id, "approved", "alice");
  await r.app.engine.idle();
  assert.equal((r.app.db.prepare("SELECT status FROM runs WHERE id=?").get(r.rid) as { status: string }).status, "succeeded");
  assert.equal(r.sent.length, 1);
});
