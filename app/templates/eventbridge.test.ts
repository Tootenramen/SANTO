// Amazon EventBridge sends a target the whole event unless told otherwise, so a CloudTrail record arrives under
// "detail". The templates that read a CloudTrail record read the record itself: the whole event starts nothing, with no
// run or case to show it. Until the product opens the envelope, each of them must say how to send the record alone.
// The envelope and the InputPath setting are from AWS's documentation as web search showed it; no AWS account was used.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

type Loaded = Template & { lab: string[]; workflow: { trigger: { when?: string } } };
const templates = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as Loaded);
/** A start condition that reads CloudTrail's `eventName` is one that reads a CloudTrail record. */
const cloudtrail = templates.filter((t) => /event\.body\.eventName\b/.test(t.workflow.trigger.when ?? ""));

test("the templates that read a CloudTrail record are these", () => {
  assert.deepEqual(cloudtrail.map((t) => t.id), ["cloud-admin-grant", "cloud-audit-disabled", "cloud-root-login", "serverless-function-backdoor"]);
});

for (const t of cloudtrail) {
  // When this fails because the envelope now starts a run, the lab's warning is out of date: change both.
  test(`${t.id}: the whole EventBridge event starts nothing, and the lab says what to send instead`, async () => {
    const fx = t.fixtures[0]!;
    const whole = { version: "0", "detail-type": "AWS API Call via CloudTrail", source: "aws.cloudtrail", account: "111122223333", detail: fx.event };
    assert.equal(await outcome(t, fx, whole), "no run");
    assert.notEqual(await outcome(t, fx, whole.detail), "no run", "what $.detail sends does start it");
    const told = t.lab.filter((step) => step.includes("EventBridge"));
    assert.equal(told.length, 1);
    assert.match(told[0]!, /starts nothing.*\$\.detail \(InputPath\)/);
  });
}

// A GuardDuty finding uses other names than the template reads, so the record alone is not enough: the lab has to give the
// input transformer's variables, and what they produce from a finding must be handled like the template's own event.
test("guardduty-finding-triage: the lab's EventBridge mapping turns a finding into the event the template reads", async () => {
  const t = templates.find((x) => x.id === "guardduty-finding-triage")!;
  const fx = t.fixtures[0]!;
  const own = fx.event as { finding_id: string; detector_id: string; type: string; severity: number; account: string };
  const whole = {
    version: "0", "detail-type": "GuardDuty Finding", source: "aws.guardduty", account: "999999999999",
    detail: { schemaVersion: "2.0", id: own.finding_id, accountId: own.account, type: own.type, severity: own.severity, service: { serviceName: "guardduty", detectorId: own.detector_id } },
  };
  assert.equal(await outcome(t, fx, whole), "no run", "the whole event, as sent by default");
  assert.equal(await outcome(t, fx, whole.detail), "no run", "the finding alone");
  const told = t.lab.filter((step) => step.includes("EventBridge"));
  assert.equal(told.length, 1);
  const pairs = [...told[0]!.matchAll(/\b([a-z_]+) = \$\.([A-Za-z.]+[A-Za-z])/g)];
  const mapped = Object.fromEntries(pairs.map(([, name, path]) => [name!, path!.split(".").reduce((x: unknown, k) => (x as Record<string, unknown> | undefined)?.[k], whole)]));
  assert.deepEqual(mapped, own);
  assert.equal(await outcome(t, fx, mapped), await outcome(t, fx, fx.event));
});
