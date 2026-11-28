import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MUTANTS, applyMutant } from "../qa/mutation/mutate.ts";

// QA-3 coverage map: every security-stance rule in 00_BIBLE.md has at least one mutant (qa/mutation/mutate.ts) that removes
// it, so new stance text cannot land without a guard. Running the mutants (minutes each) stays out of npm test; here we only
// check the map, and report mutants whose pattern no longer matches the source (stale) as a diagnostic.
const root = join(import.meta.dirname, "..");
const bible = readFileSync(join(root, "00_BIBLE.md"), "utf8");
const stance = bible.split("## Security stance")[1]!.split("\n## ")[0]!;
const rules = [...stance.matchAll(/^(\d+)\. \*\*(.+?)\*\*/gm)].map((m) => ({ n: Number(m[1]), title: m[2]! }));
// Not code: there is nothing a mutant could delete.
const EXEMPT: Record<number, string> = { 7: "Honest claims" };

test("mutants: 00_BIBLE.md stance rules parse (1..7)", () => {
  assert.deepEqual(rules.map((r) => r.n), [1, 2, 3, 4, 5, 6, 7]);
  for (const [n, title] of Object.entries(EXEMPT)) assert.equal(rules.find((r) => r.n === Number(n))?.title.replace(/\.$/, ""), title, `exempt rule ${n} changed`);
});

test("mutants: every stance rule has at least one mutant that removes it", () => {
  const counts = rules.filter((r) => !EXEMPT[r.n]).map((r) => [`S${r.n} ${r.title}`, MUTANTS.filter((m) => m.rule.startsWith(`S${r.n} `)).length] as const);
  assert.deepEqual(counts.filter(([, c]) => c === 0), [], "a stance rule with no mutant is a rule no test is proven to enforce");
});

test("mutants: ids are unique; stale ones (file or pattern gone) are reported", (t) => {
  const ids = MUTANTS.map((m) => m.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  const stale: string[] = [];
  for (const m of MUTANTS) {
    if (!existsSync(join(root, m.file))) { stale.push(`${m.id}: ${m.file} does not exist`); continue; }
    const a = applyMutant(readFileSync(join(root, m.file), "utf8").replace(/\r\n/g, "\n"), m);
    if (typeof a === "string") stale.push(`${m.id}: ${a}`);
  }
  // A stale mutant means the guarded line moved: the quality lane re-points it; it must not block the lane that moved it.
  for (const s of stale) t.diagnostic(`stale mutant ${s}`);
});
