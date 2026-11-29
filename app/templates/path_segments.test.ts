// An event value that fills a path segment must name one thing. When it is missing, "." or "..", the request goes somewhere
// else: DELETE {base}/rules/{rule_id} becomes DELETE {base}/rules/ (the collection) or DELETE {base}/. urlencode() and the
// pack URL encoder leave dots alone, and URL parsing folds "." and ".." away. The refusal belongs in the engine, where it
// also covers pack actions and workflows people write themselves (server/engine/url_path.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

type Body = Record<string, unknown>;

test("no write goes to a changed path when a value in the URL is missing, \".\" or \"..\"", async () => {
  const wrong = new Set<string>();
  let tried = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = JSON.parse(readFileSync(join(DIR, f), "utf8")) as Template;
    const fields = [...new Set([...JSON.stringify(t.workflow).matchAll(/urlencode\([^}]*?event\.body\.([A-Za-z0-9_.]+)/g)].map((m) => m[1]!))];
    // Every address the template's own fixtures write to: a changed value may send one fixture down another's branch
    // (a sandbox trail renamed "." is no longer a sandbox trail, and pages), which is not a changed address.
    const own = new Set<string>();
    for (const fx of t.fixtures) { const r = await outcome(t, fx, fx.event); if (r !== "no run") for (const c of (JSON.parse(r) as { calls: string[] }).calls) own.add(c); }
    for (const field of fields) for (const fx of t.fixtures) {
      if ((await outcome(t, fx, fx.event)) === "no run") continue;
      for (const how of [undefined, ".", ".."]) {
        const event = structuredClone(fx.event) as Body;
        const path = field.split(".");
        const at = path.slice(0, -1).reduce<unknown>((x, k) => (x as Body | undefined)?.[k], (event.body ?? event) as Body) as Body | undefined;
        if (at?.[path.at(-1)!] === undefined) continue;
        if (how === undefined) delete at[path.at(-1)!]; else at[path.at(-1)!] = how;
        const text = await outcome(t, fx, event);
        tried++;
        if (text === "no run") continue;
        for (const call of (JSON.parse(text) as { calls: string[] }).calls) {
          if (call.startsWith("get ")) continue;
          // Missing: other writes may change with it, so only an empty segment counts. Dots: any write the first run did not make.
          const bad = how === undefined ? /\/\/|\/$/.test(call.slice(call.indexOf("/"))) && !own.has(call) : !own.has(call);
          if (bad) wrong.add(`${t.id} ${field} ${how ?? "missing"}: ${call}`);
        }
      }
    }
  }
  assert.ok(tried > 50, `only ${tried} variants ran`);
  assert.deepEqual([...wrong].sort(), []);
});
