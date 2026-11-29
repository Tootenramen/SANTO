// A vendor, a proxy or a captive page can answer 200 with a body that says nothing: {}, null, [] or plain text. That is not
// an all-clear. So where a fixture ends in a case or asks a person, the same run with any one of its successful replies
// replaced by such a body must still end in a case or a question. (A template once logged "no breach on record" for
// `200 null`.) Only replies that a fixture mocks are changed; an unmocked call already gets {"ok":true}, which says nothing
// about what was asked. No live service was tried.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

const SHAPES: Record<string, unknown> = { "{}": {}, "null": null, "[]": [], "a line of text": "Service temporarily unavailable" };

const reaches = (o: string): boolean => {
  if (o === "no run") return false;
  const r = JSON.parse(o) as { cases: string[]; cards: string[] };
  return r.cases.length > 0 || r.cards.length > 0;
};

test("a 2xx reply that says nothing never turns a case or a question into silence", async () => {
  const lost: string[] = [];
  let checked = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template;
    for (const fx of t.fixtures) {
      const mocks = fx.mocks ?? [];
      const answered = mocks.map((m, i) => ((m.status ?? 200) < 300 ? i : -1)).filter((i) => i >= 0);
      if (!answered.length || !reaches(await outcome(t, fx, fx.event))) continue;
      for (const i of answered) {
        for (const [name, body] of Object.entries(SHAPES)) {
          checked++;
          const changed = { ...fx, mocks: mocks.map((m, j) => (j === i ? { ...m, body } : m)) };
          if (!reaches(await outcome(t, changed, fx.event))) lost.push(`${t.id} [${fx.name}] ${mocks[i]!.url_contains} answering ${name}`);
        }
      }
    }
  }
  assert.ok(checked > 60, `only ${checked} replies changed`);
  assert.deepEqual(lost, []);
});
