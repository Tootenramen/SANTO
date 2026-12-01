// Zscaler pack against the fake in fakes/zscaler.ts. Built from public docs. Not tested against Zscaler.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import { zscalerFake } from "./fakes/zscaler.ts";
import type { FakeOptions } from "./fakes/zscaler.ts";
import { validatePack } from "../server/packs/packs.ts";
import type { Pack } from "../server/packs/packs.ts";

const LABEL = "Built from public docs. Not tested against Zscaler.";
const DIR = import.meta.dirname;
const pack = JSON.parse(readFileSync(join(DIR, "zscaler.json"), "utf8")) as Pack & { description: string; verified: boolean };
const SECRET = "fake-secret-value-0123456789";
const URLS = ["bad.example.test", "login-acme.example.test"];

test("the pack loads, carries the label, stays unverified, never calls itself supported, and every change waits for approval", () => {
  assert.deepEqual(validatePack(pack), []);
  assert.ok(pack.description.startsWith(LABEL));
  assert.equal(pack.verified, false);
  assert.doesNotMatch(JSON.stringify(pack), /\bsupported\b/i);
  const changes = ["block_urls", "unblock_urls", "add_category_urls", "remove_category_urls", "activate_changes"];
  for (const [name, a] of Object.entries(pack.actions)) {
    assert.equal(a.requires_approval === true, changes.includes(name), name);
    assert.ok(a.description?.includes(LABEL), `${name}: label`);
  }
  assert.deepEqual(Object.entries(pack.actions).filter(([, a]) => a.undo).map(([n, a]) => `${n}>${a.undo!.action}`), ["block_urls>unblock_urls", "add_category_urls>remove_category_urls"]);
});

test("every operation the pack performs has a row with a public source URL", () => {
  const doc = readFileSync(join(DIR, "ZSCALER_SOURCES.md"), "utf8");
  assert.ok(doc.includes(LABEL) && doc.includes("UNVERIFIED"));
  for (const op of ["oauth2Token", ...Object.keys(pack.actions)]) {
    const row = doc.split("\n").find((l) => l.startsWith(`| \`${op}\``));
    assert.ok(row, `${op}: a row`);
    assert.match(row!, /https:\/\//, `${op}: a source URL`);
  }
});

type Step = { action: string; input: unknown };
async function run(steps: Step[], options: Partial<FakeOptions> = {}, clientSecret = SECRET) {
  const fake = zscalerFake({ clientId: "fake-client-id", clientSecret: SECRET, ...options });
  const srv = await listen(fake.handler);
  const app = makeApp({ packsDir: DIR });
  app.secrets.set("ZSCALER_CLIENT_ID", "fake-client-id");
  app.secrets.set("ZSCALER_CLIENT_SECRET", clientSecret);
  assert.deepEqual(app.configurePack("zscaler", { config: { base_url: srv.url, login_base: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
  const hook = app.createHook({ name: "zs", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: steps.flatMap((s, i) => [
    { id: `ask${i}`, type: "approval", message: "go?" }, { id: `s${i}`, type: "action", action: `zscaler.${s.action}`, input: s.input },
  ]) }).errors, []);
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  assert.equal(fake.calls.length, 0, "nothing is sent before the approval, not even a token request");
  for (let n = 0; n < steps.length; n++) {
    const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(id) as { id: string } | undefined;
    if (!apr) break;
    app.engine.decide(apr.id, "approved", "dana");
    await app.engine.idle();
  }
  const state = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(id) as { status: string; error: string | null };
  const recorded = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()) + String(state.error);
  assert.ok(!recorded.includes(SECRET) && !recorded.includes("fake-zscaler-token"), "neither the secret nor a token is recorded");
  await srv.close();
  return { state, fake };
}

test("block then activate: the change is staged first and live only after activation", async () => {
  const staged = await run([{ action: "block_urls", input: { urls: URLS } }]);
  assert.equal(staged.state.status, "succeeded", String(staged.state.error));
  assert.deepEqual([staged.fake.staged(), staged.fake.active()], [URLS, []]);
  const live = await run([{ action: "block_urls", input: { urls: URLS } }, { action: "activate_changes", input: {} }]);
  assert.equal(live.state.status, "succeeded", String(live.state.error));
  assert.deepEqual(live.fake.active(), URLS);
  assert.deepEqual(live.fake.calls.map((c) => `${c.method} ${c.path}`), [
    "POST /oauth2/v1/token",
    "POST /zia/api/v1/security/advanced/blacklistUrls?action=ADD_TO_LIST",
    "POST /zia/api/v1/status/activate",
  ]);
});

for (const status of [400, 403, 409, 429, 500] as const) {
  test(`a ${status} from the denylist call fails the run and activation is never sent`, async () => {
    const r = await run([{ action: "block_urls", input: { urls: URLS } }, { action: "activate_changes", input: {} }], { failWith: status });
    assert.equal(r.state.status, "failed");
    assert.match(r.state.error ?? "", new RegExp(String(status)));
    assert.ok(!r.fake.calls.some((c) => c.path.endsWith("/status/activate")));
  });
}

test("a wrong secret never reaches a ZIA route", async () => {
  const r = await run([{ action: "block_urls", input: { urls: URLS } }], {}, "wrong-secret-value-0123456789");
  assert.equal(r.state.status, "failed");
  assert.match(r.state.error ?? "", /oauth2_token_failed/);
  assert.deepEqual(r.fake.calls.map((c) => c.path), ["/oauth2/v1/token"]);
});
