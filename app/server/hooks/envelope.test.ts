// An Amazon EventBridge delivery of a CloudTrail record starts the templates written for the record, with nothing for the
// user to set up. What was sent is still what is stored, and a redaction rule holds whichever way its path is written.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp } from "../../tests/helpers.ts";
import { DIR, outcome } from "../../templates/fixture_run.ts";
import type { Template } from "../../templates/fixture_run.ts";
import { templateFits } from "../ai/readable.ts";
import type { TemplateFields } from "../ai/readable.ts";
import { inferShape, parseBody } from "./ingress.ts";
import { openEnvelope } from "./envelope.ts";

const wrap = (detail: unknown, over: Record<string, unknown> = {}) =>
  ({ version: "0", id: "env-1", "detail-type": "AWS API Call via CloudTrail", source: "aws.iam", account: "999999999999", time: "2026-11-30T00:00:00Z", region: "us-east-1", resources: [], detail, ...over });
const templates = readdirSync(DIR).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template & TemplateFields & { workflow: { trigger: { when?: string } } });
const cloudtrail = templates.filter((t) => /event\.body\.eventName\b/.test(t.workflow.trigger.when ?? ""));

test("every CloudTrail template does the same with the whole EventBridge event as with the record alone", async () => {
  assert.ok(cloudtrail.length >= 4);
  for (const t of cloudtrail) {
    const fx = t.fixtures[0]!;
    const alone = await outcome(t, fx, fx.event);
    assert.notEqual(alone, "no run", t.id);
    assert.equal(await outcome(t, fx, wrap(fx.event)), alone, t.id);
  }
});

test("the source's learned shape still says which templates fit it", () => {
  for (const t of cloudtrail) {
    const shape = inferShape(parseBody("application/json", Buffer.from(JSON.stringify(wrap(t.fixtures[0]!.event)))));
    assert.ok(templateFits(shape, templates).fits.some((f) => f.id === t.id), t.id);
  }
});

test("opening adds the record's fields and changes no field that was sent", () => {
  const record = { eventName: "ConsoleLogin", eventSource: "signin.amazonaws.com", source: "inner", id: "inner", userIdentity: { type: "Root" } };
  const sent = wrap(record, { "detail-type": "AWS Console Sign In via CloudTrail" });
  const open = openEnvelope(structuredClone(sent)) as Record<string, unknown>;
  assert.deepEqual(open, { ...sent, eventName: "ConsoleLogin", eventSource: "signin.amazonaws.com", userIdentity: { type: "Root" } });
  assert.deepEqual([open.source, open.id], ["aws.iam", "env-1"], "where both use a name, the envelope's stays");
  const hostile = openEnvelope(parseBody("application/json", Buffer.from(JSON.stringify(wrap({ eventName: "x", eventSource: "y" })).replace('"eventName"', '"__proto__":{"polluted":1},"eventName"')))) as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(hostile), Object.prototype);
  assert.equal(({} as { polluted?: unknown }).polluted, undefined);
});

test("any other body with a detail object is left exactly as sent", () => {
  const record = { eventName: "n", eventSource: "s" };
  for (const body of [
    wrap(record, { version: "1" }), wrap(record, { source: "my.app" }), wrap(record, { "detail-type": "GuardDuty Finding" }),
    wrap({ eventSource: "s" }), wrap([record]), { detail: record }, [wrap(record)],
  ]) assert.deepEqual(openEnvelope(structuredClone(body)), body);
});

for (const path of ["userIdentity.accessKeyId", "detail.userIdentity.accessKeyId"]) {
  test(`a redaction rule written as ${path} keeps the value off disk and out of what workflows read`, () => {
    const app = makeApp();
    const hook = app.createHook({ name: "h", auth: "none", redact_paths: [path] } as never);
    const body = Buffer.from(JSON.stringify(wrap({ eventName: "n", eventSource: "s", userIdentity: { accessKeyId: "fake-key-id-0000000001" } })));
    const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body, authReason: "t", source: "t" });
    const row = app.db.prepare("SELECT body, body_sha256 FROM events WHERE id=?").get(r.event_id) as { body: Uint8Array; body_sha256: string };
    const stored = Buffer.from(row.body);
    assert.ok(!stored.toString("utf8").includes("fake-key-id-0000000001"));
    assert.equal(row.body_sha256, createHash("sha256").update(stored).digest("hex"));
    const read = app.ingress.scopeOf(r.event_id)!.body as { userIdentity: { accessKeyId: string }; detail: { userIdentity: { accessKeyId: string } } };
    assert.deepEqual([read.userIdentity.accessKeyId, read.detail.userIdentity.accessKeyId], ["[redacted]", "[redacted]"]);
    // The envelope is what is stored: nothing was added to the bytes.
    assert.equal((JSON.parse(stored.toString("utf8")) as { eventName?: unknown }).eventName, undefined);
  });
}
