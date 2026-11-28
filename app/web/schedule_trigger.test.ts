// The builder's check of a schedule must never refuse one the engine accepts, and must catch the wrong shape early.
//   node --disable-warning=ExperimentalWarning --test web/schedule_trigger.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseCron } from "../server/engine/control.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "50_workflows.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const isScheduled"), to = src.indexOf("// ---------- validation");
const ctx = { hookName: (id: string) => `hook ${id}` };
const { scheduleProblem, triggerText } = vm.runInNewContext(`${src.slice(from, to)}\n({ scheduleProblem, triggerText })`, ctx) as {
  scheduleProblem: (e: string) => string; triggerText: (t: { hook?: string; schedule?: string }) => string;
};

test("every schedule the engine accepts is accepted by the builder", () => {
  for (const ok of ["0 2 * * *", "*/15 * * * *", "0 9-17/2 * * 1-5", "1,31 0 1,15 * *", "  5   4  *  *  7 ", "0/10 * * * *"]) {
    parseCron(ok);
    assert.equal(scheduleProblem(ok), "", ok);
  }
});

test("the wrong shape is said before saving, and the engine refuses it too", () => {
  for (const bad of ["", "0 2 * *", "0 2 * * * *", "@daily", "0 2 * * mon", "0 -2 * * *", "a b c d e"]) {
    assert.throws(() => parseCron(bad), undefined, bad);
    assert.notEqual(scheduleProblem(bad), "", bad);
  }
});

test("a scheduled workflow is described by its schedule, never as an undefined hook", () => {
  assert.equal(triggerText({ schedule: "0 2 * * *" }), 'on the schedule "0 2 * * *" (UTC)');
  assert.equal(triggerText({ hook: "hk_1" }), "on hook hk_1");
});
