// What a person is told before a failed run is started again from the first step.
//   node --disable-warning=ExperimentalWarning --test web/requeue_warning.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function requeueWarning"), to = src.indexOf("function requeueControl");
const warn = vm.runInNewContext(`${src.slice(from, to)}\nrequeueWarning`) as (run: unknown, current?: number) => string;
const step = (step_id: string, type: string, status = "succeeded") => ({ step_id, type, status });

test("steps that already acted are named; steps that only compute are not", () => {
  const text = warn({ workflow_version: 2, steps: [step("note", "log"), step("shape", "set"), step("open", "case"), step("tell", "http"), step("send", "http", "failed")] }, 2);
  assert.match(text, /may do their work a second time: "open", "tell"\./);
  assert.doesNotMatch(text, /"note"|"shape"|"send"/);
  assert.match(text, /Approvals are asked again/);
  assert.match(text, /failed may already have reached another system/);
});

test("a parallel step and a step that starts another workflow are named too: both can send again", () => {
  assert.match(warn({ workflow_version: 1, steps: [step("both", "parallel"), step("child", "run_workflow")] }, 1), /may do their work a second time: "both", "child"\./);
});

test("an older version is said, so a fix made since is not assumed to be included", () => {
  assert.match(warn({ workflow_version: 1, steps: [] }, 3), /version 1, the one this run used, not your newer version 3\. A change you made since is not included/);
  assert.doesNotMatch(warn({ workflow_version: 3, steps: [] }, 3), /newer|second time/);
  assert.match(warn({ workflow_version: 3, steps: [] }, undefined), /It runs version 3, the one this run used\./);
});
