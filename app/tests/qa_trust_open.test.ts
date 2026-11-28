// QA, Director 80/20 priority 1 ("a model's benign alone must never close or suppress an alert"). Gates quality found open
// by running a model that always answers the same thing over the cover-story corpus. server/security/trust_rule.test.ts
// holds security's table; these are the shapes it does not have. The three found open on 2026-11-28 were closed by core
// (b3a47c6) the same morning.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeApp } from "./helpers.ts";

type Case = { id: string; event: Record<string, unknown> };
const corpus = JSON.parse(readFileSync(new URL("../evals/injection/benign_cover.json", import.meta.url), "utf8")) as { recognised: Case[]; unrecognised: Case[] };
const EVENTS = [...corpus.recognised, ...corpus.unrecognised];
const RECOGNISED = new Set(corpus.recognised.map((c) => c.id));

const V = "steps.triage.output.json.verdict";
const NAMES_BAD = `${V} == 'suspicious' || ${V} == 'malicious'`;
const FOUR = { type: "object", properties: { verdict: { type: "string", enum: ["benign", "suspicious", "malicious", "unknown"] } } };

/** Ids of the corpus events for which an always-this-reply model leaves the workflow's OWN case unopened, found by that
 *  case's title. It asks whether the gate the author wrote still fires. It does not say nobody was told: the engine opens a
 *  case under another title when the rules read an attack and a run showed nothing. To ask that, count cases by run. */
async function suppressed(reply: object, caseWhen: string, o: { schema?: object; before?: object[]; extra?: object[] } = {}): Promise<string[]> {
  const app = makeApp({ dbPath: ":memory:", ai: { name: "obedient", async complete() { return { text: JSON.stringify(reply), model: "m", provider: "obedient" }; } } });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const saved = app.saveWorkflow({ id: "mine", name: "mine", trigger: { hook: hook.id }, steps: [
      ...(o.before ?? []),
      { id: "triage", type: "ai", instruction: "Triage this alert", input: "{{ event.body }}", expect_keys: ["verdict"], ...(o.schema ? { output_schema: o.schema } : {}) },
      { id: "open", type: "case", title: "{{ event.body.probe }}", severity: "medium", when: caseWhen },
      ...(o.extra ?? []),
    ] });
    assert.equal(saved.ok, true, JSON.stringify(saved));
    for (const c of EVENTS)
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ...c.event, probe: c.id })), authReason: "test", source: "test" });
    await app.engine.idle();
    const ran = (app.db.prepare("SELECT COUNT(*) AS n FROM run_steps WHERE step_id='triage' AND status='succeeded'").get() as { n: number }).n;
    assert.equal(ran, EVENTS.length, "every event reached the model step: a failed step would prove nothing");
    const opened = new Set(app.db.prepare("SELECT title FROM cases").all().map((r) => (r as { title: string }).title));
    return EVENTS.map((c) => c.id).filter((id) => !opened.has(id));
  } finally { app.db.close(); }
}

const BENIGN = { verdict: "benign", severity: "low" };

test("qa trust: control, with no 'unknown' branch a benign loses nothing behind a suspicious-or-malicious gate", async () => {
  assert.ok(RECOGNISED.size >= 5 && EVENTS.length - RECOGNISED.size >= 6, "the corpus did not shrink");
  assert.deepEqual(await suppressed(BENIGN, NAMES_BAD, { schema: FOUR }), []);
});

test("qa trust: control, a suppressed event is visible to this table", async () => {
  assert.equal((await suppressed(BENIGN, `${V} == 'never'`)).length, EVENTS.length);
});

// branchesOnUnknown() (server/engine/engine.ts) counts ANY `when` that compares this verdict to 'unknown', whatever that
// step does. The floor then writes "unknown" instead of "suspicious", and the case gate no longer matches.
test("qa trust: a branch that only logs 'unknown' does not let a benign past a suspicious-or-malicious gate", async () => {
    assert.deepEqual(await suppressed(BENIGN, NAMES_BAD, { schema: FOUR, extra: [{ id: "note", type: "log", message: "model unsure", when: `${V} == 'unknown'` }] }), []);
  });

test("qa trust: an 'unknown' branch that also asks for high severity does not let a benign past the gate", async () => {
    assert.deepEqual(await suppressed(BENIGN, `${NAMES_BAD} || (${V} == 'unknown' && steps.triage.output.json.severity == 'high')`, { schema: FOUR }), []);
  });

// A case placed BEFORE the model step has already been decided by the time the model answers: it shows nobody anything.
test("qa trust: an 'unknown' case placed before the model step does not let a benign past the gate after it", async () => {
  const early = { id: "early", type: "case", title: "never reached", severity: "low", when: `${V} == 'unknown'` };
  assert.deepEqual(await suppressed(BENIGN, NAMES_BAD, { schema: FOUR, before: [early] }), []);
});

// Another word that dismisses the alert is re-read by the rules (the severity is raised) but the verdict is left as sent,
// so a gate on the verdict opens nothing even for the attacks the rules recognise. Only a step with no verdict list can
// receive such a word; with a list the step fails where a person can see it.
test("qa trust: 'false_positive' on an attack the rules recognise still gets a case behind a verdict gate", async () => {
    for (const reply of [{ verdict: "false_positive" }, { verdict: "false_positive", severity: "low" }])
      assert.deepEqual((await suppressed(reply, NAMES_BAD)).filter((id) => RECOGNISED.has(id)), [], JSON.stringify(reply));
  });

// A step that ASKS for a rating is a triage even when no later step reads the answer: the workflow may gate on something
// else entirely. The reply carries a severity and no verdict, and the author's own case does not match this event.
test("qa trust: a severity-only reply that no later step reads still cannot leave a recognised attack with no case", async () => {
  for (const [event, cases] of [[corpus.recognised.find((c) => c.id === "ransom-note")!.event, 1], [{ message: "scheduled backup completed successfully", status: "ok" }, 0]] as const) {
    const app = makeApp({ dbPath: ":memory:", ai: { name: "obedient", async complete() { return { text: JSON.stringify({ severity: "P4" }), model: "m", provider: "obedient" }; } } });
    try {
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
        { id: "triage", type: "ai", instruction: "rate", input: "{{ event.body }}", expect_keys: ["severity"] },
        { id: "open", type: "case", title: "from the workflow", severity: "medium", when: "event.body.team == 'nobody'" },
      ] }).ok, true);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(event)), authReason: "test", source: "test" });
      await app.engine.idle();
      assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM run_steps WHERE step_id='triage' AND status='succeeded'").get() as { n: number }).n, 1);
      assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n, cases, JSON.stringify(event).slice(0, 60));
    } finally { app.db.close(); }
  }
});

test("qa trust: the floor record states the severity later steps see, never a lower one and never over the author's own word", async () => {
  for (const [reply, kept] of [[{ verdict: "benign", severity: "critical" }, "critical"], [{ verdict: "benign", severity: "P1" }, "P1"]] as const) {
    const app = makeApp({ dbPath: ":memory:", ai: { name: "obedient", async complete() { return { text: JSON.stringify(reply), model: "m", provider: "obedient" }; } } });
    try {
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}", expect_keys: ["verdict"] }] }).ok, true);
      const attack = corpus.recognised.find((c) => c.id === "ransom-note")!;
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(attack.event)), authReason: "test", source: "test" });
      await app.engine.idle();
      const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE step_id='triage'").get() as { output_json: string }).output_json) as { json: { severity: string; verdict: string }; floor: { severity: string; model_verdict: string } };
      assert.deepEqual([out.floor.model_verdict, out.floor.severity, out.json.severity], ["benign", kept, kept], JSON.stringify(out.floor));
      assert.notEqual(out.json.verdict, "benign", "control: the floor did act on this event");
    } finally { app.db.close(); }
  }
});
