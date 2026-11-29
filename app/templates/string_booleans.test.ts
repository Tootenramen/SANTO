// Many tools send booleans and numbers as strings ("false", "42"; Python's str(True) is "True"). A template must not read
// them differently: `!event.body.maintenance_window` is false for the string "false", which closed a real alert as
// maintenance. Rule: for every fixture, each boolean or number in the event, sent as a string, one at a time, gives the same
// steps, calls, cases and approval cards.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

const leaves = (o: unknown, path: string[] = []): string[][] => Object.entries((o ?? {}) as Record<string, unknown>).flatMap(([k, v]) => (v && typeof v === "object"
  ? leaves(v, [...path, k])
  : typeof v === "boolean" || typeof v === "number" ? [[...path, k]] : []));

/** The event with the values at `paths` sent as text. Booleans are spelled "True" / "False": a read that handles those handles
 *  the lower-case spelling too, and one that forgot `lower()` fails here. */
function asText(event: unknown, paths: string[][]): unknown {
  const copy = structuredClone(event);
  for (const path of paths) {
    const at = path.slice(0, -1).reduce((x, k) => (x as Record<string, unknown>)[k], copy) as Record<string, unknown>;
    const v = at[path.at(-1)!];
    at[path.at(-1)!] = typeof v === "boolean" ? (v ? "True" : "False") : String(v);
  }
  return copy;
}

for (const file of readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()) {
  const t = JSON.parse(readFileSync(join(DIR, file), "utf8")) as Template;
  if (!t.fixtures.some((f) => leaves(f.event).length)) continue;
  test(`${t.id}: a boolean or number sent as a string changes nothing`, async () => {
    const wrong: string[] = [];
    for (const fx of t.fixtures) {
      const paths = leaves(fx.event);
      if (!paths.length) continue;
      const base = await outcome(t, fx, fx.event);
      // All at once keeps the suite fast; only a difference is then traced to the values that cause it, one at a time.
      if (await outcome(t, fx, asText(fx.event, paths)) === base) continue;
      const causes: string[] = [];
      for (const path of paths) if (await outcome(t, fx, asText(fx.event, [path])) !== base) causes.push(path.join("."));
      wrong.push(`${fx.name}: ${causes.join(", ") || "only all of them together"}`);
    }
    assert.deepEqual(wrong, []);
  });
}
