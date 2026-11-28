// AI-6 proof: the explainer cites step ids and event fields, names the fix, and is exact (snapshot-style assertions
// on the whole text). Real runs through the engine, then explainRunFromDb.
import { test } from "node:test";
import assert from "node:assert/strict";
import { explainTrigger, explainRun, explainRunFromDb } from "./explain.ts";
import type { Wf } from "./explain.ts";
import { makeApp, listen } from "../../tests/helpers.ts";
import type { AIProvider } from "./provider.ts";

const WF: Wf = { id: "triage", trigger: { hook: "hk_a", when: "event.body.severity >= 7 && event.body.source == 'edr'" }, steps: [{ id: "log", type: "log", message: "x" }] };
const ev = (body: unknown, hook = "hk_a") => ({ id: "evt_1", hook, body });

test("trigger: started, false with field values, missing field, wrong hook, disabled, bad expression", () => {
  assert.deepEqual(explainTrigger(WF, ev({ severity: 9, source: "edr" })).headline, 'Started: trigger.when was true (event.body.severity = 9, event.body.source = "edr").');
  const no = explainTrigger(WF, ev({ severity: 3, source: "edr" }));
  assert.equal(no.headline, 'Not started: trigger.when was false (event.body.severity = 3, event.body.source = "edr").');
  assert.deepEqual(no.lines[0]!.cites, ["workflow:triage", "event:evt_1", "event.body.severity", "event.body.source"]);
  assert.deepEqual(explainTrigger(WF, ev({ sev: 9, source: "edr" })).fixes, ["event.body.severity is missing from this event: check the field name against the hook's learned shape."]);
  assert.equal(explainTrigger(WF, ev({}, "hk_b")).headline, "Not started: the event came from hook hk_b, the workflow listens to hk_a.");
  assert.equal(explainTrigger(WF, ev({}), false).headline, 'Not started: workflow "triage" is disabled.');
  assert.match(explainTrigger({ ...WF, trigger: { hook: "*", when: "nope(" } }, ev({})).headline, /^Not started: trigger.when could not be evaluated/);
});

test("pure run: skipped with reasons, taint failure names the AI step and the fix", () => {
  const wf: Wf = { id: "w", trigger: { hook: "*" }, steps: [
    { id: "triage", type: "ai", instruction: "t" },
    { id: "page", type: "http", when: "event.body.sev == 'high'", url: "x" },
    { id: "notify", type: "http", url: "x" },
  ] };
  const why = explainRun({
    run: { id: "run_1", status: "failed", error: "notify: tainted_input_requires_approval: add an approval step after the AI step", cursor: 2 }, wf,
    steps: [
      { idx: 0, step_id: "triage", type: "ai", status: "succeeded", error: null, output_json: JSON.stringify({ json: { severity: "high" } }) },
      { idx: 1, step_id: "page", type: "http", status: "skipped", error: null },
      { idx: 2, step_id: "notify", type: "http", status: "failed", error: "tainted_input_requires_approval: add an approval step after the AI step" },
    ],
    scope: { event: { body: { sev: "low" } } },
  });
  assert.equal(why.headline, 'Failed at "notify": uses values derived from AI output (step triage) with no human approval after the AI step.');
  assert.deepEqual(why.lines.map((l) => l.text), [
    'Ran "triage" (ai) (model output is untrusted; severity high).',
    'Skipped "page": its condition `event.body.sev == \'high\'` was false (event.body.sev = "low").',
    '"notify" (http) uses values derived from AI output (step triage) with no human approval after the AI step.',
  ]);
  assert.deepEqual(why.lines[1]!.cites, ["step:page", "event.body.sev"]);
  assert.deepEqual(why.fixes, ['Insert an approval step after "triage" and before "notify" so a human sees what will be sent.']);
});

test("real runs from the store: success with approval, rejection, http failure", async () => {
  const target = await listen((req, res) => { res.writeHead(req.url === "/bad" ? 503 : 200); res.end("{}"); });
  const ai: AIProvider = { name: "x", async complete() { return { text: '{"severity":"high","summary":"s"}', model: "m", provider: "x" }; } };
  const app = makeApp({ ai });
  try {
    const hook = app.createHook({ name: "a", auth: "none" });
    const send = (b: unknown) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(b)), authReason: "t", source: "t" });
    assert.deepEqual(app.saveWorkflow({ id: "ok", name: "ok", trigger: { hook: hook.id, when: "event.body.kind == 'ok'" }, steps: [
      { id: "triage", type: "ai", instruction: "t", input: "{{ event.body }}" },
      { id: "gate", type: "approval", message: "send?" },
      { id: "send", type: "http", method: "POST", url: `${target.url}/good`, body: { s: "{{ steps.triage.json.severity }}" } },
    ] }).errors, []);
    assert.deepEqual(app.saveWorkflow({ id: "bad", name: "bad", trigger: { hook: hook.id, when: "event.body.kind == 'bad'" }, steps: [
      { id: "call", type: "http", url: `${target.url}/bad` },
    ] }).errors, []);

    const r1 = send({ kind: "ok" }).runs[0]!;
    await app.engine.idle();
    assert.equal(explainRunFromDb(app.db, r1)!.headline, 'Waiting for a human approval at "gate".');
    const apr = (id: string) => (app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(id) as { id: string }).id;
    app.engine.decide(apr(r1), "approved", "dana");
    await app.engine.idle();
    const w1 = explainRunFromDb(app.db, r1)!;
    assert.equal(w1.headline, "Succeeded: 3 of 3 steps ran.");
    assert.deepEqual(w1.lines.map((l) => l.text), ['Ran "triage" (ai) (model output is untrusted; severity high).', 'Ran "gate" (approval) (approved by dana).', 'Ran "send" (http) (HTTP 200).']);

    const r2 = send({ kind: "ok" }).runs[0]!;
    await app.engine.idle();
    app.engine.decide(apr(r2), "rejected", "lee", "not convinced");
    await app.engine.idle();
    const w2 = explainRunFromDb(app.db, r2)!;
    assert.equal(w2.headline, 'Stopped: a human rejected the approval at "gate".');
    assert.match(w2.lines[1]!.text, /^A human rejected "gate" \(lee: not convinced\); nothing after it ran\.$/);
    assert.ok(w2.lines[1]!.cites[1]!.startsWith("approval:"));

    const r3 = send({ kind: "bad" }).runs[0]!;
    await app.engine.idle();
    const w3 = explainRunFromDb(app.db, r3)!;
    assert.equal(w3.headline, 'Failed at "call": got HTTP 503 from the target.');
    assert.deepEqual(w3.fixes, ["The target failed: retry later or add retries."]);
    assert.equal(explainRunFromDb(app.db, "run_nope"), undefined);
  } finally { await target.close(); }
});
