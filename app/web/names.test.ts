// The console's source files share one scope once built. A second top-level function with the same name silently replaces
// the first: Settings' decoy-secret card once replaced the decoy-hook card, and the whole Hooks screen stopped loading.
//   node --disable-warning=ExperimentalWarning --test web/names.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "src");

test("no two top-level functions in the console share a name", () => {
  const seen = new Map<string, string[]>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".js")))
    for (const m of readFileSync(join(dir, file), "utf8").matchAll(/^(?:async )?function\s+([A-Za-z0-9_$]+)/gm)) seen.set(m[1]!, [...(seen.get(m[1]!) ?? []), file]);
  assert.ok(seen.size > 100, `only ${seen.size} functions found: the pattern no longer matches the sources`);
  assert.deepEqual([...seen].filter(([, files]) => files.length > 1), []);
});
