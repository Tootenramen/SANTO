// Review of case correlation (core fb6dbbf). A `case` step with `correlate: {key}` attaches a repeat alert to the newest open
// case with the same key: the event becomes EVIDENCE on that case and the severity can rise. Keys come from sender-controlled
// data, so the key space is a trust boundary: one workflow's senders must not be able to write into another workflow's cases,
// and an alert whose key field is missing must not join every other such alert.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

const SPEC = "core: namespace correlation keys by workflow (e.g. `${wf.id}|${key}`) so one workflow's senders cannot attach to another's cases";
void SPEC; // fixed by core 2026-10-27; kept as the record of what this test demanded

function setup() {
  const app = makeApp();
  const phish = app.createHook({ name: "mail-gateway", auth: "santo" });
  const open = app.createHook({ name: "public-form", auth: "none" }); // e.g. a "report a problem" form anyone can post to
  assert.deepEqual(app.saveWorkflow({ id: "phish", name: "phishing", trigger: { hook: phish.id }, steps: [
    { id: "c", type: "case", title: "Phish for {{ event.body.user }}", severity: "high", correlate: { key: "{{ event.body.user }}" } },
  ] }).errors, []);
  assert.deepEqual(app.saveWorkflow({ id: "reports", name: "user reports", trigger: { hook: open.id }, steps: [
    { id: "c", type: "case", title: "Report from {{ event.body.reporter }}", severity: "low", correlate: { key: "{{ event.body.reporter }}" } },
  ] }).errors, []);
  const fire = async (hook: string, body: unknown) => {
    app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" });
    await app.engine.idle();
  };
  const cases = () => app.db.prepare("SELECT id, title, severity FROM cases ORDER BY created_at").all() as { id: string; title: string; severity: string }[];
  const evidence = (caseId: string) => (app.db.prepare("SELECT COUNT(*) n FROM case_links WHERE case_id=? AND kind='evidence'").get(caseId) as { n: number }).n;
  return { app, phish, open, fire, cases, evidence };
}

test("case correlation: a sender of another workflow cannot attach events to this workflow's open case", async () => {
  const { phish, open, fire, cases, evidence } = setup();
  await fire(phish.id, { user: "alice@corp.example" });
  const [kase] = cases();
  const before = evidence(kase!.id);
  await fire(open.id, { reporter: "alice@corp.example", text: "planted evidence" });
  assert.equal(evidence(kase!.id), before, "the public form's event became evidence on the phishing case");
  assert.equal(cases().length, 2, "the report opens its own case");
});

test("case correlation: alerts whose key field is missing do not collapse into one case", async () => {
  const { phish, fire, cases } = setup();
  await fire(phish.id, { subject: "no user field" });
  await fire(phish.id, { subject: "another, unrelated" });
  assert.equal(cases().length, 2, "an empty key must mean 'do not correlate', not a shared bucket");
});

test("case correlation: control - repeats inside one workflow join the open case", async () => {
  const { phish, fire, cases, evidence } = setup();
  await fire(phish.id, { user: "bob@corp.example" });
  await fire(phish.id, { user: "bob@corp.example" });
  assert.equal(cases().length, 1);
  assert.equal(evidence(cases()[0]!.id), 2);
});
