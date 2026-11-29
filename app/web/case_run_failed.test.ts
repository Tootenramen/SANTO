// A run that failed after opening or joining a case is said in words on that case, never as a raw record, and counted
// once per run.
//   node --disable-warning=ExperimentalWarning --test web/case_run_failed.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "80_more.js"), "utf8").replace(/\r\n/g, "\n");
const cut = (a: string, b: string) => src.slice(src.indexOf(a), src.indexOf(b));
const code = cut("function timelineText", "function failedRunsBanner");
const fn = vm.runInNewContext(`${code}\n({ timelineText, failedRuns, failedRunsText })`) as {
  timelineText: (t: unknown) => string; failedRuns: (c: unknown) => string[]; failedRunsText: (n: number) => string;
};
const failed = (run: string) => ({ kind: "run_failed", data: { run, error: "contain: HTTP 500", note: "x" } });

test("the entry reads as a warning with the reason", () => {
  assert.equal(fn.timelineText(failed("run_1")), "A run did not finish. Do not assume anything it was going to do has happened.\nWhy: contain: HTTP 500");
});

test("failed runs are counted once each, and a case without one has none", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(fn.failedRuns({ timeline: [failed("run_1"), { kind: "comment", data: {} }, failed("run_2"), failed("run_1")] }))), ["run_1", "run_2"]);
  assert.equal(fn.failedRuns({ timeline: [{ kind: "created", data: {} }] }).length, 0);
  assert.equal(fn.failedRuns({}).length, 0);
  assert.equal(fn.failedRunsText(2), "2 runs on this case did not finish. Do not assume anything they were going to do has happened.");
});

const rerun = vm.runInNewContext(`${cut("function newestRerun", "async function sayRerun")}\n({ newestRerun, rerunText })`) as {
  newestRerun: (l: unknown, run: string) => string | null; rerunText: (status: string, only: boolean) => string;
};

test("a rerun is followed to the newest one, and a run nobody started again has none", () => {
  const letters = [{ run_id: "run_2", requeued_run: "run_3" }, { run_id: "run_1", requeued_run: "run_2" }, { run_id: "run_9", requeued_run: null }];
  assert.equal(rerun.newestRerun(letters, "run_1"), "run_3");
  assert.equal(rerun.newestRerun(letters, "run_9"), null);
  assert.equal(rerun.newestRerun(null, "run_1"), null);
});

test("a rerun marked succeeded is not said to have handled the case, and each other ending is named", () => {
  assert.equal(rerun.rerunText("succeeded", true), "It was started again, and the new run is marked succeeded. Read it before treating this case as handled.");
  assert.equal(rerun.rerunText("failed", false), "The latest one was started again, and the new run failed too.");
  assert.match(rerun.rerunText("rejected", true), /a person rejected/);
  assert.match(rerun.rerunText("waiting_approval", true), /waiting for approval/);
  for (const s of ["queued", "running", "waiting"]) assert.match(rerun.rerunText(s, true), /has not finished/, s);
});
