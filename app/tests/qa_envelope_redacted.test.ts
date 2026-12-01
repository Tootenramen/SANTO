// A hook with redact_paths takes its own way through ingest: the body is parsed while it is redacted. An EventBridge
// delivery must be opened on that way too, or a redaction rule silently stops the CloudTrail playbooks from starting.
// Reading the stored event back opens it again, so only what ingest itself does with the body shows this.
//   node --disable-warning=ExperimentalWarning --test tests/qa_envelope_redacted.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.ts";

const delivery = JSON.stringify({
  version: "0", id: "env-1", "detail-type": "AWS API Call via CloudTrail", source: "aws.iam", account: "999999999999", region: "us-east-1", resources: [],
  detail: { eventName: "AttachUserPolicy", eventSource: "iam.amazonaws.com", userIdentity: { accessKeyId: "fake-key-id-0000000001" } },
});

for (const [name, redact] of [["without redaction", undefined], ["with a redaction rule", ["userIdentity.accessKeyId"]]] as const) {
  test(`${name}: a trigger written for the record starts on the whole delivery`, async () => {
    const app = makeApp();
    try {
      const hook = app.createHook({ name: "h", auth: "none", ...(redact ? { redact_paths: [...redact] } : {}) } as never);
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id, when: "event.body.eventName == 'AttachUserPolicy'" }, steps: [{ id: "ask", type: "approval", message: "go?" }] }).errors, []);
      const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(delivery), authReason: "t", source: "t" });
      await app.engine.idle();
      assert.equal(r.runs.length, 1);
    } finally { app.db.close(); }
  });
}
