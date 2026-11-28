// The offline scoping tool (scopesecret.ts): the limit it writes is the one the running app enforces, for a workflow and for a
// poll source, it never prints a value, the audit chain still verifies, and a typo changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { createApp } from "../app.ts";
import { tmp } from "../../tests/helpers.ts";
import { listScopes, scopeSecret } from "./scopesecret.ts";

const VALUE = "xoxb-scope-must-not-print";

function install() {
  const dir = tmp();
  const app = createApp({ dataDir: dir });
  const hook = app.createHook({ name: "edr" });
  for (const id of ["w-one", "w-two"]) assert.deepEqual(app.saveWorkflow({ id, name: id, trigger: { hook: hook.id }, steps: [{ id: "a", type: "log", message: "x" }] }).errors, []);
  const src = app.sources.create({ name: "p", url: "https://api.example.com/alerts", interval_s: 60, headers: { authorization: "Bearer {{ secrets.SLACK_TOKEN }}" }, egress_allow: ["api.example.com"] });
  assert.deepEqual(src.errors, []);
  app.secrets.set("SLACK_TOKEN", VALUE);
  app.db.close();
  return { dir, source: `source:${src.id}` };
}

test("scope a secret: the app admits only what is listed, a poll source included, and --clear lifts it", () => {
  const { dir, source } = install();
  assert.deepEqual(listScopes(dir), [{ name: "SLACK_TOKEN", scopes: null }]);
  scopeSecret(dir, "SLACK_TOKEN", { workflows: ["w-one", source] });
  let app = createApp({ dataDir: dir });
  assert.equal(app.secrets.get("SLACK_TOKEN", { workflow: "w-one" }), VALUE);
  assert.equal(app.secrets.get("SLACK_TOKEN", { workflow: source }), VALUE);
  assert.throws(() => app.secrets.get("SLACK_TOKEN", { workflow: "w-two" }), /not available to workflow w-two/);
  app.secrets.set("SLACK_TOKEN", "xoxb-replaced");
  assert.throws(() => app.secrets.get("SLACK_TOKEN", { workflow: "w-two" }), /not available/, "a new value keeps the limit");
  assert.equal(app.audit.verify().ok, true);
  app.db.close();
  scopeSecret(dir, "SLACK_TOKEN", null);
  app = createApp({ dataDir: dir });
  assert.equal(app.secrets.get("SLACK_TOKEN", { workflow: "w-two" }), "xoxb-replaced");
  assert.equal(app.audit.verify().ok, true);
  app.db.close();
});

test("scope a secret: an unknown id, an empty limit and an unknown name change nothing", () => {
  const { dir } = install();
  scopeSecret(dir, "SLACK_TOKEN", { workflows: ["w-one"] });
  const before = listScopes(dir);
  assert.throws(() => scopeSecret(dir, "SLACK_TOKEN", { workflows: ["w-one", "w-tow"] }), /no such workflow or source: w-tow/);
  assert.throws(() => scopeSecret(dir, "SLACK_TOKEN", { workflows: ["source:src_0000000000000000"] }), /no such workflow or source/);
  assert.throws(() => scopeSecret(dir, "SLACK_TOKEN", { workflows: [] }), /at least one/);
  assert.throws(() => scopeSecret(dir, "SLACK_TOKEN", { packs: ["Not A Pack"] }), /array of ids/);
  assert.throws(() => scopeSecret(dir, "MISSING", { workflows: ["w-one"] }), /unknown secret MISSING/);
  assert.deepEqual(listScopes(dir), before);
  const app = createApp({ dataDir: dir });
  app.secrets.set("OLD", "xoxb-old");
  app.secrets.vault.delete("OLD");
  app.db.close();
  assert.throws(() => scopeSecret(dir, "OLD", { workflows: ["w-one"] }), /unknown secret OLD/);
  assert.throws(() => listScopes(join(dir, "nowhere")), /no santo\.db/);
});

test("scope a secret from the shell: names and limits are printed, never a value; a bad line is refused", () => {
  const { dir } = install();
  const run = (...args: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "scopesecret.ts"), dir, ...args], { encoding: "utf8" });
  const set = run("SLACK_TOKEN", "--workflows", "w-one,w-two", "--packs", "slack");
  assert.equal(set.status, 0, set.stderr);
  const list = run();
  assert.deepEqual(JSON.parse(list.stdout).secrets, [{ name: "SLACK_TOKEN", scopes: { workflows: ["w-one", "w-two"], packs: ["slack"] } }]);
  assert.doesNotMatch(set.stdout + set.stderr + list.stdout + list.stderr, /xoxb/);
  for (const bad of [["SLACK_TOKEN"], ["SLACK_TOKEN", "--workflow", "w-one"], ["SLACK_TOKEN", "--workflows"], ["SLACK_TOKEN", "--clear", "now"]]) assert.equal(run(...bad).status, 1, bad.join(" "));
  assert.deepEqual(listScopes(dir)[0]!.scopes, { workflows: ["w-one", "w-two"], packs: ["slack"] });
});
