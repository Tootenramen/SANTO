// Proofpoint TAP pack against the fake in fakes/proofpoint_tap.ts. Built from public docs. Not tested against Proofpoint.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import { proofpointTapFake } from "./fakes/proofpoint_tap.ts";
import type { FakeOptions } from "./fakes/proofpoint_tap.ts";
import { validatePack } from "../server/packs/packs.ts";
import type { Pack } from "../server/packs/packs.ts";

const LABEL = "Built from public docs. Not tested against Proofpoint.";
const DIR = import.meta.dirname;
const pack = JSON.parse(readFileSync(join(DIR, "proofpoint_tap.json"), "utf8")) as Pack & { description: string; verified: boolean };
const PRINCIPAL = "fake-principal-0123";
const SECRET = "fake-secret-value-0123456789";
const b64 = (a: string, b: string) => Buffer.from(`${a}:${b}`).toString("base64");

test("the pack loads, carries the label, stays unverified, and is read-only: no approval, no undo, only GET", () => {
  assert.deepEqual(validatePack(pack), []);
  assert.ok(pack.description.startsWith(LABEL));
  assert.equal(pack.verified, false);
  assert.doesNotMatch(JSON.stringify(pack), /\bsupported\b/i);
  for (const [name, a] of Object.entries(pack.actions)) {
    assert.ok(!a.requires_approval && !a.undo, name);
    assert.equal((a.http.method ?? "GET").toUpperCase(), "GET", name);
    assert.ok(a.description?.includes(LABEL), `${name}: label`);
  }
});

test("every operation the pack performs has a row with a public source URL", () => {
  const doc = readFileSync(join(DIR, "PROOFPOINT_TAP_SOURCES.md"), "utf8");
  assert.ok(doc.includes(LABEL) && doc.includes("UNVERIFIED"));
  for (const op of ["auth", ...Object.keys(pack.actions)]) {
    const row = doc.split("\n").find((l) => l.startsWith(`| \`${op}\``));
    assert.ok(row, `${op}: a row`);
    assert.match(row!, /https:\/\//, `${op}: a source URL`);
  }
});

async function run(action: string, input: unknown, options: Partial<FakeOptions> = {}, basic = b64(PRINCIPAL, SECRET)) {
  const fake = proofpointTapFake({ principal: PRINCIPAL, secret: SECRET, ...options });
  const srv = await listen(fake.handler);
  const app = makeApp({ packsDir: DIR });
  app.secrets.set("TAP_BASIC_B64", basic);
  assert.deepEqual(app.configurePack("proofpoint_tap", { config: { base_url: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
  const hook = app.createHook({ name: "tap", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "act", type: "action", action: `proofpoint_tap.${action}`, input }] }).errors, []);
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const state = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(id) as { status: string; error: string | null };
  const step = app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='act'").get(id) as { output_json: string | null } | undefined;
  const recorded = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()) + String(state.error);
  assert.ok(!recorded.includes(basic) && !recorded.includes(SECRET), "the credential is never recorded");
  await srv.close();
  return { state, fake, output: step?.output_json ? JSON.parse(step.output_json) : null };
}

for (const [action, path, key] of [
  ["get_clicks_blocked", "clicks/blocked", "clicks_blocked"], ["get_clicks_permitted", "clicks/permitted", "clicks_permitted"],
  ["get_messages_blocked", "messages/blocked", "messages_blocked"], ["get_messages_delivered", "messages/delivered", "messages_delivered"], ["get_issues", "issues", "messages_delivered"],
] as const) {
  test(`${action} sends one GET with the window and JSON format and returns the events`, async () => {
    const r = await run(action, { since_seconds: 900 });
    assert.equal(r.state.status, "succeeded", String(r.state.error));
    assert.deepEqual(r.fake.calls.map((c) => `${c.method} ${c.path}`), [`GET /v2/siem/${path}?sinceSeconds=900&format=JSON`]);
    assert.equal(r.output.query_end_time, "2026-12-01T12:00:00Z");
    assert.equal(r.output[key].length, 1);
  });
}

for (const status of [400, 403, 429, 500] as const) {
  test(`a ${status} fails the run`, async () => {
    const r = await run("get_clicks_blocked", { since_seconds: 900 }, { failWith: status });
    assert.equal(r.state.status, "failed");
    assert.match(r.state.error ?? "", new RegExp(String(status)));
  });
}

test("a window over an hour is refused before anything is sent", async () => {
  const r = await run("get_clicks_blocked", { since_seconds: 7200 });
  assert.equal(r.state.status, "failed");
  assert.match(r.state.error ?? "", /input_invalid/);
  assert.equal(r.fake.calls.length, 0);
});

test("a wrong credential is a 401", async () => {
  const r = await run("get_clicks_blocked", { since_seconds: 900 }, {}, b64(PRINCIPAL, "wrong-secret-value-0123456789"));
  assert.equal(r.state.status, "failed");
  assert.match(r.state.error ?? "", /401/);
});
