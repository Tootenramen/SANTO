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
const { leftInPlace, leftWarning } = vm.runInNewContext(`${src.slice(from, to)}\n({ leftInPlace, leftWarning })`) as {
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
