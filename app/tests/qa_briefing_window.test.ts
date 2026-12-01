// The watch briefing's window is between 1 and 168 hours, and 24 when none is asked for. The whole mutant run on
// 2026-11-29 found that nothing failed when the bounds were removed.
import test from "node:test";
import assert from "node:assert/strict";
import { watchBriefing } from "../server/briefing.ts";
import { makeApp } from "./helpers.ts";

test("the briefing window is held between one hour and one week", () => {
  const app = makeApp();
  const span = (hours?: number) => {
    const b = watchBriefing(app.db, (id) => app.ingress.scopeOf(id), { now: 1_800_000_000_000, ...(hours === undefined ? {} : { hours }) });
    return (b.until - b.since) / 3_600_000;
  };
  assert.deepEqual([span(), span(Number.NaN), span(0), span(-5), span(1), span(36), span(168), span(169), span(1e9)], [24, 24, 1, 1, 1, 36, 168, 168, 168]);
});
