// Fast guard for the mutant hunt-hostname-linear. server/ai/hostile.test.ts also covers it, but on a 1 MiB body, where a
// quadratic pattern never returns and the run ends only at the suite's time limit. 64 KB is enough to tell: about 10 ms
// with the bounded pattern, about 5 s with the unbounded one (measured on this machine, 2026-11-27).
import test from "node:test";
import assert from "node:assert/strict";
import { extractIndicators } from "../server/ai/hunt.ts";

test("hunt-hostname-linear: 64 KB of dotted labels is read quickly", () => {
  const input = "a.".repeat(1 << 15) + "1";
  const t = performance.now();
  extractIndicators(input);
  const took = Math.round(performance.now() - t);
  assert.ok(took < 1500, `${took} ms (limit 1500)`);
});
