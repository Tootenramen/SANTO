// docs/market/ATTACK_COVERAGE.md is generated from the `attack` field of templates/*.json by docs/market/attack_coverage.mjs.
// This test fails when a template was added or retagged and the document was not regenerated, so the published coverage
// can never claim a technique no template maps to (or miss one that does).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// A computed specifier keeps tsc from needing types for the plain ESM script.
const SCRIPT = join(import.meta.dirname, "..", "docs", "market", "attack_coverage.mjs");
const { render } = (await import(pathToFileURL(SCRIPT).href)) as { render: (existing: string) => string };

const DOC = join(import.meta.dirname, "..", "docs", "market", "ATTACK_COVERAGE.md");
// A git-archive export on Windows may carry CRLF; the generator emits LF.
const readDoc = () => readFileSync(DOC, "utf8").replaceAll("\r\n", "\n");

test("ATTACK_COVERAGE.md is current with the templates (run node docs/market/attack_coverage.mjs)", () => {
  const existing = readDoc();
  assert.equal(render(existing), existing);
});

test("ATTACK_COVERAGE.md detects staleness: a template tag missing from the table changes the render", () => {
  const existing = readDoc();
  const stale = existing.replace(/\n\| \[T1190\][^\n]*/, "");
  assert.notEqual(stale, existing, "the fixture edit applied");
  assert.notEqual(render(stale), stale);
});
