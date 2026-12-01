// A field a workflow reads may be absent, null, "" or of another type. If the unchanged event would have raised a case or asked a person,
// the changed one must not end as nothing but a failed run: that is what a lookup does when its input is gone and nothing
// is allowed to follow it. (quality found four such pairs.)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

type Seen = { status: string; cards: string[]; cases: string[] };
const VARIANTS = ["absent", "null", "blank", "number", "list"] as const;

function changed(event: unknown, path: string[], how: (typeof VARIANTS)[number]): unknown {
  const copy = structuredClone(event) as Record<string, unknown>;
  let at: Record<string, unknown> | undefined = copy;
  for (const k of path.slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
  const key = path.at(-1)!;
  if (!at || !(key in at)) return undefined;
  if ((how === "number" || how === "list") && typeof at[key] !== "string") return undefined;
  if (how === "absent") delete at[key];
  else at[key] = how === "null" ? null : how === "blank" ? "" : how === "number" ? 4815162342 : [at[key], "second"];
  return copy;
}

test("an absent, null, blank or wrong-typed field never turns a case or a question into only a failed run", async () => {
  const lost: string[] = [];
  let ran = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template;
    const fields = [...new Set([...JSON.stringify(t.workflow).matchAll(/event\.body\.([A-Za-z0-9_.]+)/g)].map((m) => m[1]!.replace(/\.$/, "")))];
    // The first fixture that raises something is the one to take apart.
    let chosen: { i: number } | undefined;
    for (let i = 0; i < t.fixtures.length && !chosen; i++) {
      const o = await outcome(t, t.fixtures[i]!, t.fixtures[i]!.event);
      if (o === "no run") continue;
      const seen = JSON.parse(o) as Seen;
      if (seen.cards.length || seen.cases.length) chosen = { i };
    }
    if (!chosen) continue;
    const fx = t.fixtures[chosen.i]!;
    for (const field of fields) {
      for (const how of VARIANTS) {
        const event = changed(fx.event, field.split("."), how);
        if (!event) continue;
        const o = await outcome(t, fx, event);
        if (o === "no run") continue;
        ran++;
        const seen = JSON.parse(o) as Seen;
        if (seen.status === "failed" && !seen.cards.length && !seen.cases.length) lost.push(`${t.id}: ${field} ${how}`);
      }
    }
  }
  assert.ok(ran >= 300, `only ${ran} changed runs`);
  assert.deepEqual(lost, []);
});
