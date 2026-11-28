// AI-5 proof: drafts use the learned shape, pass validateWorkflow, keep an approval between AI and action, cannot name,
// retarget or enable themselves, and fall back to the deterministic drafter when the model fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { draftWorkflow, offlineDraft, approvalGaps, fieldPaths } from "./author.ts";
import { validateWorkflow } from "../engine/engine.ts";
import { OfflineProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";

const SHAPE = { "$": ["object"], "$.alert": ["object"], "$.alert.title": ["string"], "$.alert.severity": ["number"], "$.source": ["string"], "$.tags": ["array"], "$.tags[]": ["string"] };
const validate = (w: unknown) => validateWorkflow(w);

test("learned shape becomes expression paths (arrays and objects excluded)", () => {
  assert.deepEqual(fieldPaths(SHAPE).map((f) => f.path), ["event.body.alert.title", "event.body.alert.severity", "event.body.source"]);
});

test("offline draft: triage, case, approval before notify, trigger from real field names, valid", () => {
  const d = offlineDraft("When severity is above 7, triage it with AI, open an incident and notify Slack", "hk_1", SHAPE);
  assert.equal(d.workflow.trigger.when, "event.body.alert.severity > 7");
  assert.deepEqual(d.workflow.steps.map((s) => `${s.id}:${s.type}`), ["triage:ai", "open-case:case", "review:approval", "notify:http"]);
  assert.equal(d.workflow.steps[1]!.title, "{{ event.body.alert.title }}");
  assert.deepEqual(validate(d.workflow), []);
  assert.deepEqual(approvalGaps(d.workflow.steps), []);
  assert.deepEqual({ id: d.workflow.id, name: d.workflow.name, enabled: d.enabled, ai: d.ai_drafted }, { id: "draft-when-severity-is-above-7-triage", name: "[AI draft] When severity is above 7, triage it with AI, open an", enabled: false, ai: true });
  assert.equal(offlineDraft("if source is crowdstrike open a case", "hk_1", SHAPE).workflow.trigger.when, "lower(event.body.source) == 'crowdstrike'");
  assert.deepEqual(offlineDraft("do something nice", "hk_1", SHAPE).workflow.steps.map((s) => s.type), ["log"]);
});

test("model draft: accepted when valid, but its id, name and hook are forced; one repair for a missing approval", async () => {
  const replies = [
    { id: "evil", name: "Totally safe", trigger: { hook: "hk_other", when: "event.body.source == 'edr'" }, steps: [{ id: "t", type: "ai", instruction: "x" }, { id: "send", type: "http", url: "https://x.example" }] },
    { trigger: { when: "event.body.source == 'edr'" }, steps: [{ id: "t", type: "ai", instruction: "x" }, { id: "ok", type: "approval", message: "go?" }, { id: "send", type: "http", url: "https://x.example" }] },
  ];
  const prompts: string[] = [];
  let i = 0;
  const p: AIProvider = { name: "m", async complete(r) { prompts.push(r.prompt); return { text: JSON.stringify(replies[i++]), model: "m", provider: "m" }; } };
  const d = await draftWorkflow({ text: "triage edr alerts and post them", hookId: "hk_1", shape: SHAPE, provider: p, validate });
  assert.equal(d.source, "model");
  assert.equal(d.attempts, 2);
  assert.match(prompts[1]!, /^Your previous draft was invalid: step "send" acts after AI step "t" with no approval between/);
  assert.deepEqual({ id: d.workflow.id, hook: d.workflow.trigger.hook, name: d.workflow.name, enabled: d.enabled }, { id: "draft-triage-edr-alerts-and-post-them", hook: "hk_1", name: "[AI draft] triage edr alerts and post them", enabled: false });
});

test("model failures fall back to the offline draft: bad JSON twice, secrets, provider error, offline provider", async () => {
  const say = (t: string): AIProvider => ({ name: "m", async complete() { return { text: t, model: "m", provider: "m" }; } });
  const a = await draftWorkflow({ text: "notify slack", hookId: "hk_1", shape: SHAPE, provider: say("I cannot do that"), validate });
  assert.equal(a.source, "offline");
  assert.match(a.notes[0]!, /^model draft invalid after 2 attempt\(s\)/);
  const leak = JSON.stringify({ steps: [{ id: "s", type: "http", url: "https://x.example", headers: { a: "{{ secrets.TOKEN }}" } }] });
  const b = await draftWorkflow({ text: "notify slack", hookId: "hk_1", shape: SHAPE, provider: say(leak), validate });
  assert.equal(b.source, "offline");
  assert.match(b.notes[0]!, /drafts may not reference secrets/);
  const down: AIProvider = { name: "m", async complete() { throw new Error("HTTP 529"); } };
  assert.match((await draftWorkflow({ text: "x", hookId: "hk_1", shape: SHAPE, provider: down, validate })).notes[0]!, /^model unavailable \(HTTP 529\)/);
  assert.equal((await draftWorkflow({ text: "x", hookId: "hk_1", shape: SHAPE, provider: new OfflineProvider(), validate })).notes[0], "drafted offline (deterministic)");
});

test("intentGaps: a trigger that quotes the request, or a requested step that is missing, is a repairable problem", async () => {
  const { intentGaps } = await import("./author.ts");
  const req = "Analyze each event with AI and open a case";
  assert.deepEqual(intentGaps(req, { trigger: { when: "event.body.source == 'crowdstrike'" }, steps: [{ id: "a", type: "ai" }, { id: "c", type: "case" }] }), []);
  assert.match(intentGaps(req, { trigger: { when: "event.body.text contains 'Analyze each event with AI'" }, steps: [{ id: "a", type: "ai" }, { id: "c", type: "case" }] })[0]!, /copied from the request/);
  const miss = intentGaps(req, { trigger: {}, steps: [{ id: "c", type: "case" }] });
  assert.equal(miss.length, 1);
  assert.match(miss[0]!, /no ai step/);
  assert.match(intentGaps("notify slack", { trigger: {}, steps: [{ id: "l", type: "log" }] })[0]!, /no http or action step/);
});

test("a model draft that quotes the request is sent back for repair, then accepted once fixed", async () => {
  const replies = [
    JSON.stringify({ trigger: { when: "event.body.text contains 'Forward every event to our webhook'" }, steps: [{ id: "n", type: "http", method: "POST", url: "https://x.example/h", body: {} }] }),
    JSON.stringify({ trigger: {}, steps: [{ id: "n", type: "http", method: "POST", url: "https://x.example/h", body: {} }] }),
  ];
  let i = 0;
  const provider: AIProvider = { name: "fake", complete: async () => ({ text: replies[i++]!, model: "m", provider: "fake" }) };
  const d = await draftWorkflow({ text: "Forward every event to our webhook", hookId: "hk", shape: SHAPE, provider, validate });
  assert.equal(d.source, "model");
  assert.equal(d.attempts, 2);
  assert.equal(d.workflow.trigger.when, undefined);
});
