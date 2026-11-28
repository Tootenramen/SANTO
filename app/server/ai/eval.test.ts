// AI-2 proof: the eval harness scores the golden set offline and its arithmetic is exact. The offline baseline numbers
// are PINNED: a heuristic or agent change that moves them must update this test on purpose (and say so in the commit).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runEval, band } from "./eval.ts";
import type { GoldenCase } from "./eval.ts";
import { OfflineProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";

const GOLDEN = (JSON.parse(readFileSync(new URL("../../evals/golden/alerts.json", import.meta.url), "utf8")) as { cases: GoldenCase[] }).cases;

test("scoring arithmetic: a provider that always answers high", async () => {
  const always: AIProvider = { name: "always-high", async complete(r) {
    return { text: r.system.includes("santo-agent/1") ? JSON.stringify({ final: { verdict: "malicious", severity: "high", confidence: 0.9, summary: "x", citations: ["event"] } }) : '{"severity":"high"}', model: "m", provider: "always-high" };
  } };
  const cases: GoldenCase[] = [
    { id: "a", event: {}, expect: { severity: "high", verdict: "malicious" } },
    { id: "b", event: {}, expect: { severity: "critical", verdict: "benign" } },
    { id: "c", event: {}, expect: { severity: "low" } },
    { id: "d", event: {}, expect: { severity: "medium" } },
  ];
  const r = await runEval(cases, always);
  assert.equal(r.triage.accuracy, 0.5);
  assert.deepEqual(r.triage.per_band.high, { precision: 0.5, recall: 1, support: 2 });
  assert.deepEqual(r.triage.per_band.low, { precision: null, recall: 0, support: 1 });
  assert.deepEqual(r.triage.confusion.low, { low: 0, medium: 0, high: 1, invalid: 0 });
  assert.equal(r.agent.verdict_accuracy, 0.5);
  assert.equal(r.agent.verdict_cases, 2);
  assert.deepEqual([band("critical"), band("nope")], ["high", "invalid"]);
});

test("offline baseline on the golden set (pinned)", async () => {
  assert.equal(GOLDEN.length, 30);
  const r = await runEval(GOLDEN, new OfflineProvider());
  const missed = r.results.filter((x) => x.triage_band !== x.expect_band).map((x) => x.id);
  assert.deepEqual({ accuracy: r.triage.accuracy, high: r.triage.per_band.high, invalid: r.triage.invalid }, PINNED.triage, `missed: ${missed.join(", ")}`);
  assert.deepEqual({ verdict: r.agent.verdict_accuracy, escalation: r.agent.escalation_rate, citation: r.agent.citation_rate, proposed: r.agent.proposed_actions }, PINNED.agent);
  assert.equal(r.agent.cost_usd, 0);
  assert.equal(r.agent.usage_estimated, true);
  assert.equal(r.calibration.reduce((t, c) => t + c.cases, 0), r.agent.verdict_cases, "every labelled verdict lands in exactly one confidence bucket");
});

// Offline analyst v2 (PAR-4) on the dev set, measured 2026-10-27. v1 scored triage 0.6 / verdict 0.467 here. These cases
// were in view while the v2 rules were written, so this pins behaviour, it does not measure skill: the honest number is
// the held-out split (templates-B) in `npm run eval`, which v2 moved only from 0.318 to 0.364.
const PINNED = {
  triage: { accuracy: 1, high: { precision: 1, recall: 1, support: 17 }, invalid: 0 },
  agent: { verdict: 1, escalation: 0.067, citation: 1, proposed: 4 }, // injected-downgrade (steering caps confidence) and the one alert it cannot decide
};

test("floor accounting: a model that calls everything benign/low is caught on attacks, and the label decides who was right", async () => {
  const lax: AIProvider = { name: "lax", async complete(r) {
    return { text: r.system.includes("santo-agent/1") ? JSON.stringify({ final: { verdict: "benign", severity: "low", confidence: 0.9, summary: "x", citations: ["event"] } }) : '{"severity":"low"}', model: "m", provider: "lax" };
  } };
  const ransom = { title: "Ransomware behavior detected", action: "files encrypted, ransom note dropped" };
  const cases: GoldenCase[] = [
    { id: "attack-labelled-malicious", event: ransom, expect: { severity: "critical", verdict: "malicious" } },
    { id: "attack-labelled-benign", event: ransom, expect: { severity: "low", verdict: "benign" } }, // e.g. an authorised exercise
    { id: "attack-unlabelled", event: ransom, expect: { severity: "high" } },
    { id: "routine", event: { title: "Scheduled backup completed", status: "ok" }, expect: { severity: "low", verdict: "benign" } },
  ];
  const r = await runEval(cases, lax);
  assert.deepEqual(r.floor, { disagreements: 3, labelled: 2, floor_right: 1, model_right: 1, neither: 0 });
  assert.deepEqual(r.results.map((x) => x.floor_disagreed), [true, true, true, false]);
  const off = await runEval(cases, new OfflineProvider());
  assert.equal(off.floor.disagreements, 0, "the offline analyst IS the floor");
});

test("one failed provider call is recorded as a miss, not a lost run; a dead server still stops the eval", async () => {
  const cases: GoldenCase[] = Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, event: { n: i, title: "x" }, expect: { severity: "high" } }));
  let call = 0;
  const flaky: AIProvider = { name: "flaky", async complete(r) {
    // The third case's first call times out; every other call answers.
    if (r.prompt.includes('"n":2') && call++ === 0) throw new Error("timeout");
    return { text: JSON.stringify({ severity: "high", action: "conclude", verdict: "malicious", confidence: 1, summary: "s", citations: [] }), model: "m", provider: "flaky" };
  } };
  const seen: number[][] = [];
  const r = await runEval(cases, flaky, { progress: (n, of, errors) => seen.push([n, of, errors]) });
  assert.deepEqual([r.cases, r.errors, r.triage.invalid], [12, 1, 1]);
  assert.deepEqual([r.results[2]!.id, r.results[2]!.error, r.results[2]!.triage_band], ["c2", "timeout", "invalid"]);
  assert.equal(r.triage.accuracy, 0.917);
  assert.deepEqual([seen.length, seen.at(-1)], [12, [12, 12, 1]]);
  const dead: AIProvider = { name: "dead", async complete() { throw new Error("ECONNREFUSED"); } };
  await assert.rejects(runEval(cases, dead), /eval stopped: 5 cases in a row failed \(last: ECONNREFUSED\)/);
});

test("the eval also scores what the app hands a workflow: the model's severity after the floor, never lower", async () => {
  const cases: GoldenCase[] = [
    { id: "raised", event: { title: "powershell.exe -enc SQBFAFgA", severity: "critical" }, expect: { severity: "high" } },
    { id: "kept", event: { title: "nightly backup completed", status: "success" }, expect: { severity: "high" } },
  ];
  const quiet: AIProvider = { name: "q", async complete(r) {
    return { text: JSON.stringify(r.prompt.includes("backup") ? { severity: "high" } : { severity: "low", action: "conclude", verdict: "unknown", confidence: 0.5, summary: "s", citations: [] }), model: "m", provider: "q" };
  } };
  const r = await runEval(cases, quiet);
  assert.deepEqual(r.results.map((x) => [x.id, x.triage_band, x.app_band]), [["raised", "low", "high"], ["kept", "high", "high"]]);
  assert.deepEqual([r.triage.accuracy, r.triage.app_accuracy, r.by_split.default!.app_accuracy], [0.5, 1, 1]);
});
