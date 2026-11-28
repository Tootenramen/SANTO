// A sender chooses how deep an event nests. The console must not turn a few KB into megabytes of indentation.
//   node --disable-warning=ExperimentalWarning --test web/deep_json.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "00_core.js"), "utf8").replace(/\r\n/g, "\n");
const code = src.slice(src.indexOf("const INDENT_DEPTH"), src.indexOf("const plural"));
const pretty = vm.runInNewContext(`${code}\npretty`, {}) as (v: unknown) => string;
const nested = (n: number) => "[".repeat(n) + "]".repeat(n);

test("ordinary JSON is indented as before, from a value or from text", () => {
  assert.equal(pretty({ a: [1] }), '{\n  "a": [\n    1\n  ]\n}');
  assert.equal(pretty('{"a":1}'), '{\n  "a": 1\n}');
  assert.deepEqual([pretty("not json"), pretty(""), pretty(0), pretty(false)], ["not json", "—", "0", "false"]);
  assert.ok(pretty(nested(40)).split("\n").length > 40);
});

test("deep nesting is shown on one line, so the output stays about the size of the input", () => {
  for (const n of [41, 3000]) {
    const out = pretty(nested(n));
    assert.equal(out, `Nested more than 40 levels deep, so it is not indented:\n${nested(n)}`);
  }
});

test("nesting too deep to write out again says so", () => {
  let v: unknown = 1;
  for (let i = 0; i < 200_000; i++) v = [v];
  assert.equal(pretty(v), "Too deeply nested to show here.");
});
