// packs a66af3f: a count that is not a number must not end a run quietly (templates/missing_fields.test.ts tries "n/a").
// num() read blank text and true/false as numbers (" " and false are 0), so the "NOT judged" step stayed skipped while the
// alarm's own comparison was false. core fixed num() in 7b426d9. Same rule here, with those values, over every template.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "../templates/fixture_run.ts";
import type { Template } from "../templates/fixture_run.ts";

const numberFields = (o: unknown, path: string[] = []): string[][] => Object.entries((o ?? {}) as Record<string, unknown>).flatMap(([k, v]) =>
  v && typeof v === "object" && !Array.isArray(v) ? numberFields(v, [...path, k]) : typeof v === "number" ? [[...path, k]] : []);

type Seen = { status: string; calls: string[]; cards: string[]; cases: string[] };
const shows = (o: Seen) => o.cases.length > 0 || o.cards.length > 0;

test("core/packs: a count sent as blank text or as true/false does not end a run quietly", async () => {
  const wrong = new Set<string>();
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template;
    for (const fx of t.fixtures) {
      if (fx.decisions?.includes("rejected")) continue;
      const paths = numberFields(fx.event);
      if (!paths.length) continue;
      const first = await outcome(t, fx, fx.event);
      if (first === "no run" || !shows(JSON.parse(first) as Seen)) continue;
      for (const path of paths) for (const [how, value] of [["blank", " "], ["false", false]] as const) {
        const event = structuredClone(fx.event) as Record<string, unknown>;
        (path.slice(0, -1).reduce((x, k) => (x as Record<string, unknown>)[k], event as unknown) as Record<string, unknown>)[path.at(-1)!] = value;
        const text = await outcome(t, fx, event);
        if (text === "no run") continue;
        const got = JSON.parse(text) as Seen;
        if (got.status === "succeeded" && !shows(got) && !got.calls.some((c) => !c.startsWith("get "))) wrong.add(`${t.id} ${path.join(".")} ${how}`);
      }
    }
  }
  assert.deepEqual([...wrong].sort(), []);
});
