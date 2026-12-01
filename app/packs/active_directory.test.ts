// The active_directory pack against the fake in fakes/active_directory.ts. Built from public docs. Not tested against Microsoft.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import { activeDirectoryFake } from "./fakes/active_directory.ts";
import type { FakeOptions } from "./fakes/active_directory.ts";
import type { Pack } from "../server/packs/packs.ts";

const LABEL = "Built from public docs. Not tested against Microsoft.";
const DIR = import.meta.dirname;
const pack = JSON.parse(readFileSync(join(DIR, "active_directory.json"), "utf8")) as Pack & { description: string; verified: boolean };
const SECRET = "fake-secret-value-0123456789";
const IDS = { identity_id: "00104216-0539-4838-88b1-55baafdc296b", account_id: "256db173-930a-4991-9061-0d51a9a93ba5" };
const SID = "S-1-5-21-989687458-3461180213-172365591-281652";
const CHANGES = ["disable_account", "enable_account", "force_password_reset"];

test("the pack carries the label, stays unverified, never calls itself supported, and every change waits for approval", () => {
  assert.ok(pack.description.startsWith(LABEL));
  assert.equal(pack.verified, false);
  assert.doesNotMatch(JSON.stringify(pack), /\bsupported\b/i);
  for (const [name, a] of Object.entries(pack.actions)) {
    assert.ok(a.description?.includes(LABEL), `${name}: label`);
    assert.equal(a.requires_approval === true, CHANGES.includes(name), `${name}: approval`);
  }
  assert.deepEqual(Object.entries(pack.actions).filter(([, a]) => a.undo).map(([n, a]) => [n, a.undo!.action]), [["disable_account", "enable_account"]]);
});

test("every operation has a row with a public source URL", () => {
  const doc = readFileSync(join(DIR, "ACTIVE_DIRECTORY_SOURCES.md"), "utf8");
  assert.ok(doc.includes(LABEL));
  for (const op of ["token", ...Object.keys(pack.actions)]) {
    const row = doc.split("\n").find((l) => l.startsWith(`| \`${op}\``));
    assert.ok(row, `${op}: a row`);
    assert.match(row!, /https:\/\/learn\.microsoft\.com\//, `${op}: a source URL`);
  }
});

async function setup(action: string, input: unknown, options: Partial<FakeOptions> = {}) {
  const account = { id: IDS.identity_id, sid: SID, adId: IDS.account_id, isEnabled: true };
  const fake = activeDirectoryFake({ clientId: "fake-client-id", clientSecret: SECRET, accounts: [account], ...options });
  const srv = await listen(fake.handler);
  const app = makeApp({ packsDir: DIR });
  app.secrets.set("AD_GRAPH_CLIENT_ID", "fake-client-id");
  app.secrets.set("AD_GRAPH_CLIENT_SECRET", SECRET);
  assert.deepEqual(app.configurePack("active_directory", { config: { base_url: srv.url, login_base: srv.url, tenant_id: "fake-tenant" }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
  const gated = CHANGES.includes(action);
  const hook = app.createHook({ name: "ad", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    ...(gated ? [{ id: "ask", type: "approval", message: "go?" }] : []), { id: "act", type: "action", action: `active_directory.${action}`, input },
  ] }).errors, []);
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  if (gated) {
    assert.equal(fake.calls.length, 0, "nothing is sent before the approval, not even a token request");
    const approval = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(id) as { id: string };
    app.engine.decide(approval.id, "approved", "dana");
    await app.engine.idle();
  }
  const state = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(id) as { status: string; error: string | null };
  const step = app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='act'").get(id) as { output_json: string | null } | undefined;
  const recorded = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()) + String(state.error);
  assert.ok(!recorded.includes(SECRET) && !recorded.includes("fake-graph-token"), "neither the secret nor a token is recorded");
  return { app, srv, id, state, output: step?.output_json ? JSON.parse(step.output_json) : null, calls: fake.calls, account };
}

test("find_account and get_account read the identity and send no change", async () => {
  for (const [action, input] of [["find_account", { sid: SID }], ["get_account", { identity_id: IDS.identity_id }]] as const) {
    const r = await setup(action, input);
    try {
      assert.equal(r.state.status, "succeeded", String(r.state.error));
      const found = action === "find_account" ? r.output.matches[0].accounts : r.output.accounts;
      assert.equal(found[0].identifier, IDS.account_id);
      assert.deepEqual(r.calls.map((c) => c.method), ["POST", "GET"]); // the token, then the read
    } finally { await r.srv.close(); }
  }
});

for (const unwrapped of [false, true]) {
  test(`disable then rollback: enable is sent for the same account (reply ${unwrapped ? "unwrapped" : "in value"})`, async () => {
    const r = await setup("disable_account", IDS, { unwrapped });
    try {
      assert.equal(r.state.status, "succeeded", String(r.state.error));
      assert.equal(r.account.isEnabled, false);
      assert.equal(r.output.account_id, IDS.account_id);
      assert.ok(r.output.correlation_id);
      const back = await r.app.engine.rollbackRun(r.id, "erin", "false positive");
      assert.equal(back.ok, true, JSON.stringify(back));
      assert.equal(r.account.isEnabled, true);
      assert.deepEqual(r.calls.slice(1).map((c) => c.body), ["disable", "enable"].map((action) => ({ accountId: IDS.account_id, action, identityProvider: "activeDirectory" })));
    } finally { await r.srv.close(); }
  });
}

test("force_password_reset sends the documented action and has nothing to roll back", async () => {
  const r = await setup("force_password_reset", IDS);
  try {
    assert.equal(r.state.status, "succeeded", String(r.state.error));
    assert.deepEqual(r.calls.at(-1)!.body, { accountId: IDS.account_id, action: "forcePasswordReset", identityProvider: "activeDirectory" });
    const back = await r.app.engine.rollbackRun(r.id, "erin", "check");
    assert.deepEqual([back.ok, back.error], [false, "nothing to roll back"]);
  } finally { await r.srv.close(); }
});

test("a missing action permission fails the run and changes nothing", async () => {
  const r = await setup("disable_account", IDS, { actionPermission: false });
  try {
    assert.equal(r.state.status, "failed");
    assert.match(r.state.error ?? "", /403/);
    assert.equal(r.account.isEnabled, true);
  } finally { await r.srv.close(); }
});
