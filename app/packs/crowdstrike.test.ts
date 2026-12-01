// CrowdStrike pack against the fake in fakes/crowdstrike.ts. Built from public docs. Not tested against CrowdStrike.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import { crowdstrikeFake } from "./fakes/crowdstrike.ts";
import type { FakeOptions } from "./fakes/crowdstrike.ts";
import type { Pack } from "../server/packs/packs.ts";

const LABEL = "Built from public docs. Not tested against CrowdStrike.";
const DIR = import.meta.dirname;
const pack = JSON.parse(readFileSync(join(DIR, "crowdstrike.json"), "utf8")) as Pack & { description: string; verified: boolean };
const SECRET = "fake-secret-value-0123456789";

test("the pack carries the label, stays unverified, never calls itself supported, and every action waits for approval", () => {
  assert.ok(pack.description.startsWith(LABEL), "the description starts with the label");
  assert.equal(pack.verified, false);
  assert.doesNotMatch(JSON.stringify(pack), /\bsupported\b/i);
  for (const [name, a] of Object.entries(pack.actions)) {
    assert.equal(a.requires_approval, true, `${name} changes something`);
    assert.ok(a.description?.includes(LABEL), `${name}: label`);
  }
  assert.ok(readFileSync(join(DIR, "README.md"), "utf8").split("\n").some((l) => l.includes("(crowdstrike.json)") && l.includes(LABEL)), "the index row");
});

test("every operation the pack performs has a row with a public source URL", () => {
  const doc = readFileSync(join(DIR, "CROWDSTRIKE_SOURCES.md"), "utf8");
  assert.ok(doc.includes(LABEL));
  for (const op of ["oauth2AccessToken", ...Object.keys(pack.actions)]) {
    const row = doc.split("\n").find((l) => l.startsWith(`| \`${op}\``));
    assert.ok(row, `${op}: a row`);
    assert.match(row!, /https:\/\//, `${op}: a source URL`);
  }
});

async function run(action: string, ids: string[], options: Partial<FakeOptions> = {}, clientSecret = SECRET) {
  const fake = crowdstrikeFake({ clientId: "fake-client-id", clientSecret: SECRET, ...options });
  const srv = await listen(fake.handler);
  const app = makeApp({ packsDir: DIR });
  app.secrets.set("FALCON_CLIENT_ID", "fake-client-id");
  app.secrets.set("FALCON_CLIENT_SECRET", clientSecret);
  assert.deepEqual(app.configurePack("crowdstrike", { config: { base_url: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
  const hook = app.createHook({ name: "cs", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: `crowdstrike.${action}`, input: { device_ids: ids } },
  ] }).errors, []);
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  assert.equal(fake.calls.length, 0, "nothing is sent before the approval, not even a token request");
  const approval = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(id) as { id: string };
  app.engine.decide(approval.id, "approved", "dana");
  await app.engine.idle();
  const state = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(id) as { status: string; error: string | null };
  const step = app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='act'").get(id) as { output_json: string | null } | undefined;
  const recorded = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()) + String(state.error);
  assert.ok(!recorded.includes(SECRET) && !recorded.includes("fake-falcon-token"), "neither the secret nor a token is recorded");
  await srv.close();
  return { state, output: step?.output_json ? JSON.parse(step.output_json) : null, calls: fake.calls };
}

for (const action of ["contain_host", "lift_containment"]) {
  const name = action === "contain_host" ? "contain" : "lift_containment";
  test(`${action}: token (201), then one call to the documented route; the 202 reply's resources and errors are both returned`, async () => {
    const r = await run(action, ["d1", "d2"]);
    assert.equal(r.state.status, "succeeded", String(r.state.error));
    assert.deepEqual(r.calls, [
      { method: "POST", path: "/oauth2/token", status: 201 },
      { method: "POST", path: `/devices/entities/devices-actions/v2?action_name=${name}`, status: 202 },
    ]);
    assert.deepEqual([r.output.resources.map((x: { id: string }) => x.id), r.output.errors], [["d1", "d2"], []]);
  });

  test(`${action}: a 202 that lists an error keeps it where a workflow can read it (the step itself succeeds)`, async () => {
    const r = await run(action, ["d1", "d2"], { refuse: ["d2"] });
    assert.equal(r.state.status, "succeeded");
    assert.deepEqual(r.output.resources.map((x: { id: string }) => x.id), ["d1"]);
    assert.equal(r.output.errors.length, 1);
  });
}

for (const status of [400, 403, 409, 429, 500] as const) {
  test(`a documented ${status} from the device action fails the run`, async () => {
    const r = await run("contain_host", ["d1"], { failWith: status });
    assert.equal(r.state.status, "failed");
    assert.match(r.state.error ?? "", new RegExp(String(status)));
    assert.equal(r.output, null);
  });
}

test("an API client without Hosts write fails the run, and a wrong secret never reaches the device route", async () => {
  const noScope = await run("contain_host", ["d1"], { hostsWrite: false });
  assert.equal(noScope.state.status, "failed");
  assert.match(noScope.state.error ?? "", /403/);
  const badSecret = await run("contain_host", ["d1"], {}, "wrong-secret-value-0123456789");
  assert.equal(badSecret.state.status, "failed");
  assert.match(badSecret.state.error ?? "", /oauth2_token_failed: token endpoint answered 403/);
  assert.deepEqual(badSecret.calls.map((c) => c.path), ["/oauth2/token"]);
});
