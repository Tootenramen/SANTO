// APP-15, the packs half: the "which templates read this source's fields" rule (server/ai/readable.ts) checked against
// the gallery. A source that sends what a template's own fixtures send must be told that template fits.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { templateFits, type TemplateFields } from "../server/ai/readable.ts";
import { inferShape } from "../server/hooks/ingress.ts";
import type { Shape } from "../server/ai/author.ts";

type Gallery = TemplateFields & { fixtures: { event?: unknown }[] };

const gallery: Gallery[] = readdirSync(import.meta.dirname).filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(import.meta.dirname, f), "utf8")) as Gallery);

/** What a hook has learned after receiving every one of these events: all paths, all types seen. */
function learned(events: unknown[]): Shape {
  const all: Record<string, Set<string>> = {};
  for (const e of events) for (const [path, types] of Object.entries(inferShape(e))) for (const t of types) (all[path] ??= new Set()).add(t);
  return Object.fromEntries(Object.entries(all).map(([p, t]) => [p, [...t]])) as Shape;
}

test("every template is listed for a source that sends its own fixtures, except one with no trigger condition", () => {
  assert.ok(gallery.length >= 81, `gallery read: ${gallery.length}`);
  const unlisted = gallery.filter((t) => !templateFits(learned(t.fixtures.map((f) => f.event ?? {})), [t]).fits.length).map((t) => t.id);
  // phishing-triage takes whatever reaches its hook, so no field says that a source "fits" it. A new name here means a
  // template whose trigger names a field its fixtures never send, or that reads mostly fields they never send.
  assert.deepEqual(unlisted, ["phishing-triage"]);
});
