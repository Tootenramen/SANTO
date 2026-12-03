// Cortex XDR pack against the fake in fakes/cortex_xdr.ts. Built from public docs. Not tested against Palo Alto Networks.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import { cortexXdrFake } from "./fakes/cortex_xdr.ts";
import type { FakeOptions } from "./fakes/cortex_xdr.ts";
import { validatePack } from "../server/packs/packs.ts";
import type { Pack } from "../server/packs/packs.ts";

const LABEL = "Built from public docs. Not tested against Palo Alto Networks.";
const DIR = import.meta.dirname;
const pack = JSON.parse(readFileSync(join(DIR, "cortex_xdr.json"), "utf8")) as Pack & { description: string; verified: boolean };
const KEY = "fake-api-key-value-0123456789";
const KEY_ID = "fake-key-id-17";
const CHANGES = ["isolate_endpoint", "unisolate_endpoint"];

test("the pack loads, carries the label, stays unverified, never calls itself supported, and every change waits for approval", () => {
  assert.deepEqual(validatePack(pack), []);
  assert.ok(pack.description.startsWith(LABEL));
  assert.equal(pack.verified, false);
  assert.doesNotMatch(JSON.stringify(pack), /\bsupported\b/i);
  for (const [name, a] of Object.entries(pack.actions)) {
    assert.equal(a.requires_approval === true, CHANGES.includes(name), name);
    assert.ok(a.description?.includes(LABEL), `${name}: label`);
  }
  assert.deepEqual(Object.entries(pack.actions).filter(([, a]) => a.undo).map(([n, a]) => `${n}>${a.undo!.action}`), ["isolate_endpoint>unisolate_endpoint"]);
});

test("every operation the pack performs has a row with a public source URL", () => {
  const doc = readFileSync(join(DIR, "CORTEX_XDR_SOURCES.md"), "utf8");
  assert.ok(doc.includes(LABEL) && doc.includes("UNVERIFIED"));
  for (const op of ["auth", ...Object.keys(pack.actions)]) {
    const row = doc.split("\n").find((l) => l.startsWith(`| \`${op}\``));
    assert.ok(row, `${op}: a row`);
    assert.match(row!, /https:\/\//, `${op}: a source URL`);
  }
});

type Step = { action: string; input: unknown };
async function run(steps: Step[], options: Partial<FakeOptions> = {}, apiKey = KEY, keep = false) {
  const fake = cortexXdrFake({ apiKey: KEY, apiKeyId: KEY_ID, endpoints: ["ep-0001"], ...options });
  const srv = await listen(fake.handler);
  const app = makeApp({ packsDir: DIR });
  app.secrets.set("XDR_API_KEY", apiKey);
  app.secrets.set("XDR_API_KEY_ID", KEY_ID);
  assert.deepEqual(app.configurePack("cortex_xdr", { config: { base_url: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
  const hook = app.createHook({ name: "xdr", auth: "none" });
  const gated = (n: string) => CHANGES.includes(n);
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: steps.flatMap((s, i) => [
    ...(gated(s.action) ? [{ id: `ask${i}`, type: "approval", message: "go?" }] : []), { id: `s${i}`, type: "action", action: `cortex_xdr.${s.action}`, input: s.input },
  ]) }).errors, []);
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  for (let n = 0; n < steps.length; n++) {
    const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(id) as { id: string } | undefined;
    if (!apr) break;
    assert.equal(fake.calls.filter((c) => c.path.includes("/endpoints/")).length, n, "no change is sent before its approval");
    app.engine.decide(apr.id, "approved", "dana");
    await app.engine.idle();
  }
  const state = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(id) as { status: string; error: string | null };
  const recorded = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()) + String(state.error);
  assert.ok(!recorded.includes(apiKey), "the key is never recorded");
  if (!keep) await srv.close();
  return { app, id, state, fake, close: () => srv.close() };
}

test("reads send only reads and no approval is asked", async () => {
  const r = await run([{ action: "list_incidents", input: { limit: 5 } }, { action: "get_incident", input: { incident_id: "7" } }, { action: "list_alerts", input: { severity: "high", limit: 5 } }]);
  assert.equal(r.state.status, "succeeded", String(r.state.error));
  assert.equal(r.fake.calls.length, 3);
  assert.deepEqual(r.fake.isolated(), []);
});

test("isolate then rollback: the same endpoint is released", async () => {
  const r = await run([{ action: "isolate_endpoint", input: { endpoint_id: "ep-0001" } }], {}, KEY, true);
  assert.equal(r.state.status, "succeeded", String(r.state.error));
  assert.deepEqual(r.fake.isolated(), ["ep-0001"]);
  const back = await r.app.engine.rollbackRun(r.id, "erin", "false positive");
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.deepEqual(r.fake.isolated(), []);
  assert.deepEqual(r.fake.calls.map((c) => c.path), ["/public_api/v1/endpoints/isolate", "/public_api/v1/endpoints/unisolate"]);
  await r.close();
});

for (const status of [400, 403, 429, 500] as const) {
  test(`a ${status} from isolate fails the run`, async () => {
    const r = await run([{ action: "isolate_endpoint", input: { endpoint_id: "ep-0001" } }], { failWith: status });
    assert.equal(r.state.status, "failed");
    assert.match(r.state.error ?? "", new RegExp(String(status)));
    assert.deepEqual(r.fake.isolated(), []);
  });
}

test("an unknown endpoint is refused by the device and the run fails", async () => {
  const r = await run([{ action: "isolate_endpoint", input: { endpoint_id: "nope" } }]);
  assert.equal(r.state.status, "failed");
});

test("a wrong key changes nothing", async () => {
  const r = await run([{ action: "isolate_endpoint", input: { endpoint_id: "ep-0001" } }], {}, "wrong-key-value-0123456789");
  assert.equal(r.state.status, "failed");
  assert.match(r.state.error ?? "", /401/);
  assert.deepEqual(r.fake.isolated(), []);
});
