// A GuardDuty finding sent by Amazon EventBridge as it sends by default starts the finding template, with no input
// transformer to set up. What was sent is what is stored, and a redaction rule holds for the names the template reads.
// The envelope's layout is from AWS's documentation as search showed it; no AWS account was used.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp } from "../../tests/helpers.ts";
import { DIR, outcome } from "../../templates/fixture_run.ts";
import type { Template } from "../../templates/fixture_run.ts";
import { templateFits } from "../ai/readable.ts";
import type { TemplateFields } from "../ai/readable.ts";
import { inferShape, parseBody } from "./ingress.ts";
import { openEnvelope } from "./envelope.ts";

const t = JSON.parse(readFileSync(join(DIR, "guardduty-finding-triage.json"), "utf8")) as Template & TemplateFields;
type Own = { finding_id: string; detector_id: string; type: string; severity: number; account: string };
const wrap = (own: Own, over: Record<string, unknown> = {}) => ({
  version: "0", id: "env-1", "detail-type": "GuardDuty Finding", source: "aws.guardduty", account: "999999999999", time: "2026-11-30T00:00:00Z", region: "us-east-1", resources: [],
  detail: { schemaVersion: "2.0", id: own.finding_id, accountId: own.account, type: own.type, severity: own.severity, service: { serviceName: "guardduty", detectorId: own.detector_id } }, ...over,
});

test("the whole delivery does what the five fields alone do, for every fixture of the template", async () => {
  for (const fx of t.fixtures) {
    const alone = await outcome(t, fx, fx.event);
    assert.notEqual(alone, "no run", fx.name);
    assert.equal(await outcome(t, fx, wrap(fx.event as Own)), alone, fx.name);
  }
});

test("the source's learned shape says the template fits it", () => {
  const shape = inferShape(parseBody("application/json", Buffer.from(JSON.stringify(wrap(t.fixtures[0]!.event as Own)))));
  assert.ok(templateFits(shape, [t]).fits.some((f) => f.id === t.id));
});

test("the five names are added, the finding's account replaces the sender's, and nothing else changes", () => {
  const own = t.fixtures[0]!.event as Own;
  const sent = wrap(own);
  assert.deepEqual(openEnvelope(structuredClone(sent)), { ...sent, finding_id: own.finding_id, detector_id: own.detector_id, type: own.type, severity: own.severity, account: own.account });
});

test("a body that only looks like a finding is left as sent", () => {
  const own = t.fixtures[0]!.event as Own;
  for (const body of [
    wrap(own, { source: "aws.securityhub" }), wrap(own, { source: "my.app" }), wrap(own, { "detail-type": "GuardDuty Malware Protection" }), wrap(own, { version: "1" }),
    wrap(own, { detail: { id: own.finding_id, type: own.type } }), wrap(own, { detail: { id: 7, service: { detectorId: own.detector_id } } }), wrap(own, { detail: { id: own.finding_id, service: [] } }),
  ]) assert.deepEqual(openEnvelope(structuredClone(body)), body);
});

for (const [rule, read] of [["account", "account"], ["detector_id", "detector_id"], ["finding_id", "finding_id"], ["detail.accountId", "account"], ["accountId", "account"]] as const) {
  test(`a redaction rule written as ${rule} keeps the finding's value off disk and out of what workflows read`, () => {
    const app = makeApp();
    const hook = app.createHook({ name: "h", auth: "none", redact_paths: [rule] } as never);
    const own: Own = { finding_id: "fake-finding-0001", detector_id: "fake-detector-0001", type: "Recon:EC2/PortProbeUnprotectedPort", severity: 2, account: "fake-account-0001" };
    const secret = own[read];
    const body = Buffer.from(JSON.stringify(wrap(own)));
    const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body, authReason: "t", source: "t" });
    const row = app.db.prepare("SELECT body, body_sha256 FROM events WHERE id=?").get(r.event_id) as { body: Uint8Array; body_sha256: string };
    const stored = Buffer.from(row.body);
    assert.ok(!stored.toString("utf8").includes(secret), stored.toString("utf8"));
    assert.equal(row.body_sha256, createHash("sha256").update(stored).digest("hex"));
    assert.ok(!JSON.stringify(app.ingress.scopeOf(r.event_id)!.body).includes(secret));
    assert.equal((JSON.parse(stored.toString("utf8")) as { finding_id?: unknown }).finding_id, undefined, "nothing was added to the bytes");
  });
}
