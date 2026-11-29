// A dry run gets no replies. A pack input read from one is shown as not known, instead of failing the run; a live run
// still refuses the missing value (packs' request: lost-device-lock's Mac could not be tried).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "../../tests/helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
writeFileSync(join(dir, "mdm.json"), JSON.stringify({ id: "mdm", name: "mdm", version: "1", egress_hosts: ["mdm.example.com"], actions: {
  find: { input_schema: { type: "object", properties: { id: { type: "string" } } }, http: { url: "https://mdm.example.com/d/{{ input.id }}" }, output: { key: "{{ response.body.key }}" } },
  lock: { input_schema: { type: "object", required: ["key"], properties: { key: { type: "string", minLength: 32, maxLength: 40 }, pin: { type: "string", minLength: 6 } } },
    http: { method: "POST", url: "https://mdm.example.com/lock", body: { key: "{{ input.key }}", pin: "{{ input.pin }}" } } },
} }));

function setup(lock: object) {
  const app = makeApp({ packsDir: dir, fetcher: (async () => ({ status: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{}"), truncated: false })) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  const wf = { id: "w", name: "w", trigger: { hook }, steps: [{ id: "info", type: "action", action: "mdm.find", input: { id: "7" } }, { id: "lock", type: "action", action: "mdm.lock", input: lock }] };
  assert.deepEqual(app.saveWorkflow(wf).errors, []);
  const sent = app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ pin: "12" })), authReason: "t", source: "t" });
  return { app, wf, scope: app.ingress.scopeOf(sent.event_id)!, rid: sent.runs[0]! };
}

test("an input read from a reply is shown as not known in a dry run, and still refused live", async () => {
  const { app, wf, scope, rid } = setup({ key: "{{ steps.info.output.key }}" });
  const dry = await app.engine.dryRun(wf as never, scope);
  assert.equal(dry.outcome, "succeeded", JSON.stringify(dry));
  assert.match(JSON.stringify(dry.steps[1]!.input), /NOT-KNOWN-IN-A-DRY-RUN/);
  await app.engine.idle();
  assert.match((app.db.prepare("SELECT error FROM runs WHERE id=?").get(rid) as { error: string }).error, /lock: input_invalid: input\.key/);
});

test("a dry run still reports what it can know: a bad value from the event, and another field's fault", async () => {
  for (const [lock, why] of [
    [{ key: "{{ event.body.key }}" }, /input\.key/],
    [{ key: "{{ steps.info.output.key }}", pin: "{{ event.body.pin }}" }, /input\.pin: shorter than 6/],
    [{ key: "short", pin: "{{ steps.info.output.key }}" }, /input\.key: shorter than 32/],
  ] as const) {
    const { app, wf, scope } = setup(lock);
    const dry = await app.engine.dryRun(wf as never, scope);
    assert.equal(dry.outcome, "failed", JSON.stringify(lock));
    assert.match(dry.error!, why);
    await app.engine.idle();
  }
});
