// A long whole number written with a fraction of zeros (12345678901234567891.0) is rounded by JSON.parse like any other,
// so an "integer" field accepted it and the next step sent another number. It stays as its digits, as text,
// and an "integer" field must never pass on a number it cannot hold exactly, however it was written.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { parseJsonExact } from "./exact_json.ts";
import { validate } from "../packs/schema.ts";
import { makeApp, startIngress } from "../../tests/helpers.ts";

const BIG = "12345678901234567891";

test("a long whole number written with a fraction of zeros keeps its digits; other fractions and exponents do not change", () => {
  assert.deepEqual(parseJsonExact(`{"a":${BIG}.0,"b":[-${BIG}.000,9007199254740992.0]}`), { a: BIG, b: [`-${BIG}`, "9007199254740992"] });
  const left = `[9007199254740991.0,12.0,1.50,12345678901234567.5,12345678901234567891.01,1.0e300,${BIG}.0e1,1e300]`;
  assert.deepEqual(parseJsonExact(left), JSON.parse(left));
  assert.deepEqual(validate(parseJsonExact(`${BIG}.0`), { type: "integer" }), ["input: expected integer, got string"]);
});

test("an integer field refuses a whole number too large to hold exactly, in any spelling; a number field takes a large float", () => {
  for (const n of [Number(BIG), -Number(BIG), 2 ** 53, 1e300]) assert.deepEqual(validate(n, { type: "integer" }), ["input: a whole number too large to hold exactly"], String(n));
  for (const n of [Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, 0]) assert.deepEqual(validate(n, { type: "integer" }), [], String(n));
  assert.deepEqual(validate(1.5, { type: "integer" }), ["input: expected integer, got number"]);
  assert.deepEqual(validate(1e300, { type: "number" }), []);
});

test("the public task page sends a long number typed with .0 as text, without the zeros", async () => {
  const app = makeApp({});
  const ing = await startIngress(app);
  try {
    const js = await (await fetch(`${ing.url}/task/app.js`)).text();
    const typed = vm.runInNewContext(`(${/function typed\(v\)\{[^\n]*?\}(?=\n)/.exec(js)![0]})`) as (v: string) => unknown;
    assert.equal(typed(`${BIG}.0`), BIG);
    assert.equal(typed(`-${BIG}.00`), `-${BIG}`);
    assert.equal(typed("12.0"), 12);
    assert.equal(typed("12.5"), 12.5);
  } finally { await ing.close(); }
});
