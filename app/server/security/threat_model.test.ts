// Keeps docs/security/THREAT_MODEL.md honest: every test it cites (`<path>.test.ts :: name`, or `:: name` meaning the same file
// as the previous citation) must exist. A trailing "..." means "name starts with". Renaming a test without fixing the doc fails here.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function citations(md: string): { file: string; name: string }[] {
  const out: { file: string; name: string }[] = [];
  let file = "";
  for (const m of md.matchAll(/`((?:[\w/.-]+\.test\.ts)?)\s*::\s*([^`]+)`/g)) {
    if (m[1]) file = m[1];
    if (!file) throw new Error(`citation without a file: ${m[0]}`);
    out.push({ file, name: m[2]!.trim() });
  }
  return out;
}

function testNames(file: string): string[] {
  const src = readFileSync(join(ROOT, file), "utf8");
  return [...src.matchAll(/^test\("((?:[^"\\]|\\.)*)"/gm)].map((m) => JSON.parse(`"${m[1]}"`) as string);
}

/** Names of tests generated in a loop, `test(\`fuzz: ${t.name} - ...\`)`, as patterns where each ${...} matches one or more characters. */
function testPatterns(file: string): RegExp[] {
  const src = readFileSync(join(ROOT, file), "utf8");
  return [...src.matchAll(/^\s*test\(`([^`]*)`/gm)].map((m) =>
    new RegExp(`^${m[1]!.split(/\$\{[^}]*\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`));
}

export function cited(name: string, names: string[], patterns: RegExp[]): boolean {
  if (name.endsWith("...")) return names.some((n) => n.startsWith(name.slice(0, -3).trimEnd()));
  return names.includes(name) || patterns.some((p) => p.test(name));
}

test("threat model: every cited test exists", () => {
  const cites = citations(readFileSync(join(ROOT, "docs", "security", "THREAT_MODEL.md"), "utf8"));
  assert.ok(cites.length >= 25, `expected at least 25 citations, found ${cites.length}`);
  const missing = cites.filter(({ file, name }) => !cited(name, testNames(file), testPatterns(file)));
  assert.deepEqual(missing, []);
});

test("threat model: the citation checker carries the file forward and would catch a bad name", () => {
  const c = citations("`tests/security.test.ts :: no such test` and `:: another` then `server/security/egress.test.ts :: x`");
  assert.deepEqual(c, [{ file: "tests/security.test.ts", name: "no such test" }, { file: "tests/security.test.ts", name: "another" }, { file: "server/security/egress.test.ts", name: "x" }]);
  assert.equal(testNames("tests/security.test.ts").includes("no such test"), false);
  assert.equal(testNames("tests/security.test.ts").includes("private address classification"), true);
  // generated names: a pattern admits a real target name but not an invented suffix
  const pats = testPatterns("server/security/fuzz.test.ts");
  assert.equal(cited("fuzz: expr - 1500 seeded inputs, no contract violations", [], pats), true);
  assert.equal(cited("fuzz: expr - 1500 seeded inputs, no violations at all", [], pats), false);
});
