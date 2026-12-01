// Amazon EventBridge sends a target the whole event unless told otherwise, so a CloudTrail record arrives under
// "detail". The listener opens that envelope (server/hooks/envelope.ts), so the templates that read a CloudTrail record
// start from the whole event as well as from the record alone. This file holds both, and what each lab says.
// The envelope and the input settings are from AWS's documentation as web search showed it; no AWS account was used.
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
  test(`${t.id}: every fixture does the same sent as the whole EventBridge event as sent as the record alone`, async () => {
    for (const fx of t.fixtures) {
      const signIn = (fx.event as { eventName?: string }).eventName === "ConsoleLogin";
      const whole = {
        version: "0", id: "6a7e8feb-b491-4cf7-a9f1-bf3703467718", "detail-type": signIn ? "AWS Console Sign In via CloudTrail" : "AWS API Call via CloudTrail",
        source: signIn ? "aws.signin" : "aws.cloudtrail", account: "999999999999", time: "2026-11-30T12:00:00Z", region: "us-east-1", resources: [], detail: fx.event,
      };
      assert.equal(await outcome(t, fx, whole), await outcome(t, fx, fx.event), fx.name);
    }
    assert.notEqual(await outcome(t, t.fixtures[0]!, t.fixtures[0]!.event), "no run", "the first fixture starts the template");
  });
  test(`${t.id}: the lab says there is nothing to set on the EventBridge target`, () => {
    const told = t.lab.filter((step) => step.includes("EventBridge"));
    assert.equal(told.length, 1);
    assert.match(told[0]!, /you can leave the target's input settings alone/);
    assert.match(told[0]!, /\$\.detail\) starts this template too/);
  });
}

// A GuardDuty finding uses other names than the template reads. The listener adds them when the whole event arrives, so
// nothing needs setting; the finding alone starts nothing. A target set up earlier with the lab's mapping still works.
test("guardduty-finding-triage: the whole EventBridge event, and the lab's mapping of it, are handled like the template's own event", async () => {
  const t = templates.find((x) => x.id === "guardduty-finding-triage")!;
  const fx = t.fixtures[0]!;
  const own = fx.event as { finding_id: string; detector_id: string; type: string; severity: number; account: string };
  const whole = {
    version: "0", "detail-type": "GuardDuty Finding", source: "aws.guardduty", account: "999999999999",
    detail: { schemaVersion: "2.0", id: own.finding_id, accountId: own.account, type: own.type, severity: own.severity, service: { serviceName: "guardduty", detectorId: own.detector_id } },
  };
  assert.equal(await outcome(t, fx, whole.detail), "no run", "the finding alone");
  for (const each of t.fixtures) {
    const e = each.event as typeof own;
    const sentWhole = { ...whole, detail: { schemaVersion: "2.0", id: e.finding_id, accountId: e.account, type: e.type, severity: e.severity, service: { serviceName: "guardduty", detectorId: e.detector_id } } };
    const asOwn = await outcome(t, each, each.event);
    assert.notEqual(asOwn, "no run", each.name);
    assert.equal(await outcome(t, each, sentWhole), asOwn, each.name);
  }
  const told = t.lab.filter((step) => step.includes("EventBridge"));
  assert.equal(told.length, 1);
  assert.match(told[0]!, /you can leave the target's input settings alone/);
  assert.match(told[0]!, /\$\.detail\) starts nothing/);
  const pairs = [...told[0]!.matchAll(/\b([a-z_]+) = \$\.([A-Za-z.]+[A-Za-z])/g)];
  const mapped = Object.fromEntries(pairs.map(([, name, path]) => [name!, path!.split(".").reduce((x: unknown, k) => (x as Record<string, unknown> | undefined)?.[k], whole)]));
  assert.deepEqual(mapped, own);
  assert.equal(await outcome(t, fx, mapped), await outcome(t, fx, fx.event));
});
