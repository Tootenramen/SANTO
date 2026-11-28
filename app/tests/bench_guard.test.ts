import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reference, judge } from "../bench/guard.ts";

// QA-6: the guard reads its reference from the committed bench/RESULTS.md; if that table's format drifts, the guard
// would silently judge nothing. The timing run itself stays out of npm test (machine-dependent).
test("bench guard: reads the FULL (product default) reference from bench/RESULTS.md, not the NORMAL diagnostic", () => {
  const md = readFileSync(join(import.meta.dirname, "..", "bench", "RESULTS.md"), "utf8");
  const ref = reference(md);
  assert.deepEqual(Object.keys(ref).sort(), ["ai_case", "none", "set_log"]);
  for (const v of Object.values(ref)) assert.ok(v > 0 && Number.isFinite(v));
  const normalBlock = md.split("## Diagnostic")[1]!;
  const normalNone = Number(/\| `none` \| \*\*([\d.]+)\*\*/.exec(normalBlock)![1]);
  assert.notEqual(ref.none, normalNone, "must not pick the NORMAL table");
});

test("bench guard: flags a scenario below reference x (1 - tolerance), passes at the floor", () => {
  const rows = judge({ none: 200, set_log: 50 }, { none: 140, set_log: 35 }, 0.3);
  assert.deepEqual(rows.map((r) => [r.scenario, r.ok]), [["none", true], ["set_log", true]]);
  const bad = judge({ none: 200 }, { none: 139.9 }, 0.3);
  assert.equal(bad[0]!.ok, false);
});
