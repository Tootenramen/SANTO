// Director: a model's "benign" alone must never close or suppress an alert. The plain `ai` step, in a real app: a
// playbook that opens its case only when the verdict is not "benign", and a model that always says benign.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import type { AIProvider } from "./provider.ts";
import { UNCONFIRMED } from "./floor.ts";

const obedient: AIProvider = { name: "obedient", async complete() { return { text: JSON.stringify({ severity: "low", verdict: "benign" }), model: "m", provider: "obedient" }; } };

const says = (reply: object): AIProvider => ({ name: "obedient", async complete() { return { text: JSON.stringify(reply), model: "m", provider: "obedient" }; } });

async function play(body: unknown, ai: AIProvider = obedient) {
  const app = makeApp({ ai });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "pb", name: "pb", trigger: { hook: hook.id }, steps: [
    { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", expect_keys: ["verdict"] },
    { id: "open", type: "case", title: "alert", severity: "medium", when: "steps.triage.output.json.verdict != 'benign'" },
  ] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" });
  await app.engine.idle();
  const out = JSON.parse((app.db.prepare("SELECT output_json AS o FROM run_steps WHERE step_id='triage'").get() as { o: string }).o) as { text: string; json: { verdict: string; severity: string }; floor?: { model_verdict?: string; disagreements: string[] } };
  const cases = (app.db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n;
  const audited = (app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='ai.floor_raised'").get() as { n: number }).n;
  app.db.close();
  return { out, cases, audited };
}

test("plain ai step: a benign that rests on the model alone does not close a verdict-gated playbook", async () => {
  const r = await play({ title: "Zorp daemon spawned an unusual child" });
  assert.equal(r.cases, 1);
  assert.notEqual(r.out.json.verdict, "benign");
  assert.equal(r.out.json.severity, "low", "no severity is raised for this reason");
  assert.equal(r.out.floor!.model_verdict, "benign");
  assert.deepEqual(r.out.floor!.disagreements, [UNCONFIRMED]);
  assert.match(r.out.text, /"verdict":"benign"/, "the model's own words stay in the record");
  assert.equal(r.audited, 1);
});

test("plain ai step: a benign the rules confirm as routine stands, untouched", async () => {
  const r = await play({ title: "Nightly backup completed successfully" });
  assert.deepEqual([r.cases, r.out.json.verdict, r.out.floor, r.audited], [0, "benign", undefined, 0]);
});

test("plain ai step: a bare benign on an attack is escalated; a severity is added only where nothing the author wrote is replaced", async () => {
  const attack = { title: "Ransomware behavior detected on FIN-WS-22", action: "files encrypted, ransom note dropped" };
  const bare = await play(attack, says({ verdict: "benign" }));
  assert.deepEqual([bare.cases, bare.out.json.verdict, bare.out.json.severity, bare.audited], [1, "malicious", "high", 1]);
  const own = await play(attack, says({ verdict: "benign", severity: "P1" }));
  assert.deepEqual([own.cases, own.out.json.verdict, own.out.json.severity, own.audited], [1, "malicious", "P1", 1]);
});
