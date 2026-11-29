// Schedule ticks the server left out of "needs a person" are said, and "every event read as routine" is not claimed over
// them. A run that joined a case is worded, and not as something done.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const cut = (file: string, from: string, to: string) => {
  const src = readFileSync(new URL(file, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const a = src.indexOf(from), b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, from);
  return src.slice(a, b);
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const brief = vm.runInNewContext(`${cut("./src/22_briefing.js", "const quietTicksText", "ROUTES.briefing")}\n({ quietTicksText, briefNothingText })`, { plural }) as {
  quietTicksText: (n: number) => string; briefNothingText: (b: object) => string;
};
const timeline = vm.runInNewContext(`${cut("./src/80_more.js", "function timelineText", "// The runs on this case")}\ntimelineText`) as (t: object) => string;

test("quiet ticks are counted in words, one and many", () => {
  assert.equal(brief.quietTicksText(1), "1 schedule tick left nothing for a person and is not listed. It is still in the counts above.");
  assert.equal(brief.quietTicksText(24), "24 schedule ticks left nothing for a person and are not listed. They are still in the counts above.");
});

test("the empty list claims routine only for what read as routine or was resolved", () => {
  assert.match(brief.briefNothingText({ not_read: 0, read: 3 }), /every event read as routine/);
  assert.match(brief.briefNothingText({ not_read: 0, read: 3, quiet_ticks: 1 }), /apart from the schedule ticks/);
  assert.equal(brief.briefNothingText({ not_read: 0, read: 2, quiet_ticks: 2 }), "Nothing needs a person: only schedule ticks came in, and they left nothing to do.");
  assert.match(brief.briefNothingText({ not_read: 4, read: 2, quiet_ticks: 2 }), /Others have not been read/);
});

test("a run that joined a case is said in words, with a raise only when there was one", () => {
  const said = timeline({ kind: "rerun_joined", data: { run: "run_2", opened_by: "run_1" } });
  assert.equal(said, "A failed run was started again, and the new run joined this case instead of opening a second one. Joining does not show that anything was done.");
  assert.match(timeline({ kind: "rerun_joined", data: { run: "run_2", raised_to: "critical" } }), /Severity raised to critical\./);
});
