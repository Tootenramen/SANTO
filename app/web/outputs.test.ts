// APP-14, "choose the output": what the event drawer claims about a case and about actions.
//   node --disable-warning=ExperimentalWarning --test web/outputs.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "88_insight.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function caseOfEvent"), to = src.indexOf("function outputsBlock");
const { caseOfEvent, actionState } = vm.runInNewContext(`${src.slice(from, to)}\n({ caseOfEvent, actionState })`, { plural: (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}` }) as {
  caseOfEvent: (rows: unknown, id: string) => string | null | undefined; actionState: (runs: { status: string }[]) => { state: string; text: string };
};

test("no case is said only when the whole list was read", () => {
  assert.equal(caseOfEvent([{ id: "c1", event_id: "e1", status: "open" }], "e1"), "c1");
  assert.equal(caseOfEvent([], "e1"), null);
  assert.equal(caseOfEvent(null, "e1"), undefined);
  const full = Array.from({ length: 500 }, (_, i) => ({ id: "c" + i, event_id: "other" + i, status: "open" }));
  assert.equal(caseOfEvent(full, "e1"), undefined);
  assert.equal(caseOfEvent([{ id: "c1", event_id: "e1", status: "merged" }], "e1"), null);
});

test("an action is only called waiting when a run waits for a person; with no run, nothing is claimed to have happened", () => {
  assert.equal(actionState([{ status: "succeeded" }, { status: "waiting_approval" }]).state, "waiting");
  assert.equal(actionState([{ status: "failed" }]).state, "ran");
  const none = actionState([]);
  assert.equal(none.state, "none");
  assert.match(none.text, /None proposed and none taken/);
});
