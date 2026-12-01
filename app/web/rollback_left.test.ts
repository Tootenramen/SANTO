// Before a rollback is confirmed, the dialog names what it will leave in place: a run that disabled an account and
// isolated a host must not read as fully reversed when only the host has an undo.
//   node --disable-warning=ExperimentalWarning --test web/rollback_left.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const CAN_ACT"), to = src.indexOf("// Reversible actions a run took");
const { leftInPlace, leftWarning, noUndoLine, sharedRuns } = vm.runInNewContext(`${src.slice(from, to)}\n({ leftInPlace, leftWarning, noUndoLine, sharedRuns })`) as {
  noUndoLine: (l: unknown, s?: unknown[]) => string; sharedRuns: (c: unknown[]) => string[];
  leftInPlace: (r: unknown, d: unknown[], c: unknown[]) => string[]; leftWarning: (r: unknown, d: unknown[], c: unknown[]) => string;
};
const step = (idx: number, step_id: string, type: string, status = "succeeded") => ({ idx, step_id, type, status });
const names = (v: string[]) => v.join();

test("a finished action with no undo is named; the one with an undo and the steps that cannot act are not", () => {
  const run = { steps: [step(0, "isolate", "action"), step(1, "disable", "action"), step(2, "tell", "http"), step(3, "note", "log"), step(4, "open", "case"), step(5, "later", "action", "skipped")] };
  assert.equal(names(leftInPlace(run, [], [{ step_id: "isolate" }])), "disable,tell");
  assert.match(leftWarning(run, [], [{ step_id: "isolate" }]), /^Not reversed by this: "disable", "tell"\. Each finished/);
});

test("loops and parallel steps count only when something inside can act and has no undo; unknown ones count", () => {
  const run = { steps: [step(0, "quiet", "foreach"), step(1, "loop", "foreach"), step(2, "both", "parallel"), step(3, "covered", "parallel"), step(4, "unread", "parallel")] };
  const defs = [{ do: { type: "log" } }, { do: { type: "action" } }, { branches: [{ id: "a", type: "action" }, { id: "b", type: "http" }] }, { branches: [{ id: "c", type: "action" }, { id: "d", type: "set" }] }];
  assert.equal(names(leftInPlace(run, defs, [{ step_id: "a" }, { step_id: "c" }])), "loop,both,unread");
});

test("a failed step that may have acted is said; with nothing left there is no warning", () => {
  assert.match(leftWarning({ steps: [step(0, "isolate", "action"), step(1, "disable", "action", "failed")] }, [], [{ step_id: "isolate" }]), /^"disable" failed, and may still have reached/);
  assert.equal(leftWarning({ steps: [step(0, "isolate", "action")] }, [], [{ step_id: "isolate" }]), "");
});

test("what the server says has no undo is named with its action and count, and not listed a second time", () => {
  const run = { steps: [step(0, "isolate", "action"), step(1, "disable", "action"), step(2, "block", "table_upsert")], not_undone: [{ step_id: "disable", action: "okta.suspend", times: 3 }] };
  const text = leftWarning(run, [], [{ step_id: "isolate" }]);
  assert.ok(text.startsWith(`SANTO has no undo for what these steps changed: "disable" (okta.suspend, 3 times).`), text);
  assert.ok(text.includes(`Also not reversed by this: "block".`), text);
  assert.equal(text.split(`"disable"`).length, 2);
  assert.equal(noUndoLine([]), "");
  assert.equal(noUndoLine(undefined), "");
});

test("a call its reply did not confirm is not said to have changed anything", () => {
  const rec = (action: string, confirmed?: boolean) => JSON.stringify({ action, pack_sha256: "ab", ...(confirmed === false ? { confirmed } : {}) });
  const row = (step_id: string, input_json: string) => ({ idx: 0, step_id, type: "action", status: "succeeded", input_json });
  const posted = [{ step_id: "post", action: "slack.post_message", times: 1 }];
  assert.equal(noUndoLine(posted, [row("post", rec("slack.post_message"))]), `SANTO has no undo for what these steps changed: "post" (slack.post_message). That stays until you reverse it in the other system.`);
  assert.equal(noUndoLine(posted, [row("post", rec("slack.post_message", false))]), `SANTO has no undo for what these steps changed or may have changed: "post" (slack.post_message: the reply did not confirm it). What did happen stays until you reverse it in the other system.`);
  // a loop: its row lists the calls that were not confirmed
  const loop = row("each", JSON.stringify({ requests: [{ action: "okta.suspend", pack_sha256: "ab", confirmed: false }] }));
  assert.match(noUndoLine([{ step_id: "each", action: "okta.suspend", times: 3 }], [loop]), /"each" \(okta\.suspend, 3 times: not every reply confirmed it\)/);
  // a branch of a parallel step has no row of its own; a row of the same name elsewhere is not borrowed from
  assert.match(noUndoLine([{ step_id: "branch", action: "okta.suspend", times: 1 }], [loop]), /may have changed: "branch" \(okta\.suspend: the reply did not confirm it\)/);
  assert.doesNotMatch(noUndoLine(posted, [row("post", rec("slack.post_message")), row("other", rec("slack.post_message", false))]), /may have/);
  assert.match(leftWarning({ steps: [row("post", rec("slack.post_message", false))], not_undone: posted }, [], []), /^SANTO has no undo for what these steps changed or may have changed/);
});

test("the other runs holding an open undo are listed once each; an undo already done holds nothing", () => {
  assert.equal(names(sharedRuns([{ status: "pending", shared_with: ["run_a", "run_b"] }, { status: "failed", shared_with: ["run_a"] }, { status: "done", shared_with: ["run_c"] }, { status: "pending" }])), "run_a,run_b");
});

const failureSrc = src.slice(src.indexOf("function rollbackFailure"), src.indexOf("// What a rollback leaves as it is"));
const failure = vm.runInNewContext(`${failureSrc};rollbackFailure`) as (x: unknown) => string;
test("a shared-target refusal the dialog did not show tells the person to open it again, not to send a field", () => {
  const text = failure({ body: { error: "shared_with_other_run: run_a did the same thing. Send shared_ok to roll back anyway.", shared: [{ seq: 1, undo: "x", run: "run_a" }] }, message: "m" });
  assert.ok(text.includes("Nothing ran. Close this, open Roll back again"), text);
  assert.ok(!text.includes("shared_ok"), text);
});
