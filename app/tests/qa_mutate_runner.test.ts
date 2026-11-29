// QA: the mutation runner once recorded "killed" for a stage that exited non-zero after 9 ms without running any test. A
// kill needs proof that tests ran and failed, or a real timeout.
import test from "node:test";
import assert from "node:assert/strict";
import { suiteOutcome } from "../qa/mutation/mutate.ts";

const summary = (fail: number, cancelled = 0) => `ℹ tests 3\nℹ pass ${3 - fail - cancelled}\nℹ fail ${fail}\nℹ cancelled ${cancelled}\n`;

test("qa runner: only a reported failure or a real timeout catches a mutant", () => {
  assert.equal(suiteOutcome(0, undefined, summary(0)), "passed");
  assert.equal(suiteOutcome(1, undefined, summary(1)), "failed");
  assert.equal(suiteOutcome(1, undefined, summary(0, 1)), "failed");
  assert.equal(suiteOutcome(1, undefined, "# fail 2\n"), "failed", "the TAP reporter");
  assert.equal(suiteOutcome(null, "ETIMEDOUT", ""), "timeout");
  for (const [status, code, out] of [[null, "ENAMETOOLONG", ""], [null, "ENOENT", ""], [null, undefined, ""], [1, undefined, "Could not find 'x.test.ts'"], [1, undefined, summary(0)],
    [3221225786, undefined, ""], [1, undefined, "a log line that says fail 4"]] as const)
    assert.equal(suiteOutcome(status, code, out), "not run", JSON.stringify([status, code, out]));
});
