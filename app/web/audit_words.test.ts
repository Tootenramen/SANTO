// The audit view and the live feed say what happened to a secret's limit and to a confirmed fact, in words.
//   node --disable-warning=ExperimentalWarning --test web/audit_words.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "10_shell.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const who = "), to = src.indexOf("function feedRow");
const { describe } = vm.runInNewContext(`${src.slice(from, to)}\n({ describe })`, { wfName: (id: string) => (id === "wf-a" ? "Isolate" : id), hookName: (id: string) => id }) as {
  describe: (e: { action: string; actor: string; data: Record<string, unknown> }) => { text: string; link?: string[] };
};
const say = (action: string, data: Record<string, unknown>, actor = "user:alex") => describe({ action, actor, data }).text;

test("a limit set, removed and enforced", () => {
  assert.equal(say("secret.scoped", { name: "EDR_TOKEN", scopes: { workflows: ["wf-a"] } }), "alex limited secret EDR_TOKEN to 1 workflow or source");
  assert.equal(say("secret.scoped", { name: "EDR_TOKEN", scopes: { workflows: ["a", "b"], packs: ["edr"] } }), "alex limited secret EDR_TOKEN to 2 workflows or sources and 1 pack");
  assert.equal(say("secret.scoped", { name: "EDR_TOKEN", scopes: null }), "alex removed the limit on secret EDR_TOKEN");
  assert.equal(say("secret.denied", { name: "EDR_TOKEN", consumer: { workflow: "wf-a" } }, "engine"), "Secret EDR_TOKEN refused to Isolate: its limit does not include it");
  assert.equal(say("secret.denied", { name: "EDR_TOKEN", consumer: { workflow: "wf-a", pack: "edr" } }, "engine"), "Secret EDR_TOKEN refused to pack edr: its limit does not include it");
});

test("a fact confirmed, confirmed again and removed", () => {
  const fact = { value: "backup-01", role: "backup-server" };
  assert.equal(say("memory.added", fact, "alex"), "alex confirmed what backup-01 is: backup server");
  assert.equal(say("memory.reconfirmed", fact, "alex"), "alex confirmed again what backup-01 is: backup server");
  assert.equal(say("memory.removed", fact, "alex"), "alex removed what was confirmed about backup-01: backup server");
});

test("a tripped decoy says what was reached for and by whom, and where to look", () => {
  assert.equal(say("secret.canary_tripped", { name: "OLD_KEY", consumer: { workflow: "wf-a" } }, "engine"), "Decoy secret OLD_KEY was reached for by Isolate. Nothing real should use it: find out who set that up");
  assert.equal(say("hook.canary_hit", { hook: "hk_1", method: "POST", source: "203.0.113.9" }, "ingress"), "A decoy webhook address was called (POST from 203.0.113.9)");
  assert.equal(say("secret.canary_set", { ref: "abc" }), "alex marked a secret as a decoy");
  for (const action of ["secret.canary_tripped", "hook.canary_hit"]) {
    assert.deepEqual(JSON.parse(JSON.stringify(describe({ action, actor: "engine", data: {} }).link)), ["cases"], action);
    // a toast of tone "bad" is the one quiet hours do not mute
    assert.match(src, new RegExp('"' + action.replace(".", "\\.") + '": \\["[^"]+", null, "bad"'), action);
  }
});

test("what stopped, was let in the long way round or may not have happened is said in words and alerts", () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["auth.break_glass", { role: "admin", reason: "pager, 3am" }, /^alex took emergency access as admin\. Reason given: pager, 3am$/],
    ["workflow.auto_paused", { workflow: "wf-a", limit: 30 }, /^Isolate switched itself off at its limit of 30 runs a minute\./],
    ["workflow.breaker_tripped", { workflow: "wf-a", cap: 5, run: "run_1" }, /^Isolate reached its limit of 5 actions an hour/],
    ["compensation.failed", { run: "run_1", undo: "edr.release", error: "http 500" }, /^Undoing with edr\.release failed: http 500\. What it was undoing may still be in place$/],
    ["hook.backpressure", { hook: "hk_1" }, /^hk_1 is refusing events because the run queue is full/],
    ["action.unconfirmed", { action: "edr.isolate", run: "run_1" }, /^The reply to edr\.isolate does not show/],
    ["source.failed", { source: "src_1", error: "HTTP 401", retry_in_s: 120 }, /^A poll source could not be read: HTTP 401\. Next try in 120 s$/],
  ];
  for (const [action, data, words] of cases) {
    assert.match(say(action, data), words, action);
    assert.ok(src.includes('"' + action + '": ["'), action + " has no alert");
  }
});

test("a schedule that fired names the workflow, and says when one run stood for several times", () => {
  assert.equal(say("schedule.fired", { workflow: "wf-a", missed: 0, event: "evt_1" }, "scheduler"), "Isolate started on its schedule");
  assert.equal(say("schedule.fired", { workflow: "wf-a", missed: 3, event: "evt_1" }, "scheduler"), "Isolate started on its schedule. 3 more of its times had passed too; it ran once for all of them");
});
