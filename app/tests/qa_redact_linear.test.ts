// abf00a9 lets a name carry apostrophes. The rule may then start after ".'" in the middle of a run it already scanned, so
// text such as a.'a.'a.' costs the square of its length. Redaction runs on the WHOLE event before the 60,000-character
// cut, on the loop ingress and admin share, and a hook accepts 1 MiB by default. server/ai is ai's.
import test from "node:test";
import assert from "node:assert/strict";
import { pseudonymize } from "../server/ai/redact.ts";

const took = (s: string) => { const t = performance.now(); pseudonymize(s, "salt"); return performance.now() - t; };

test("qa redact: control, ordinary text of the same size is quick and the apostrophe name is still hidden", () => {
  assert.ok(took("a. ".repeat(21_846)) < 500);
  assert.doesNotMatch(pseudonymize("mail o'brien@corp.example now", "salt").text, /brien/);
});

test("qa redact: 64 KB of names ending in a dot or dash before an apostrophe stays linear", { todo: "ai: second lookbehind of the EMAIL rule must also refuse a start after [._%+-]'" }, () => {
  for (const unit of ["a.'", "a-'", ".'"]) {
    const ms = took("=" + unit.repeat(Math.ceil(65_536 / unit.length)));
    assert.ok(ms < 500, `${JSON.stringify(unit)}: ${Math.round(ms)} ms`);
  }
});
