import test from "node:test";
import assert from "node:assert/strict";
import { evalExpr } from "./expr.ts";

const run = (src: string, x: unknown) => evalExpr(src, { scope: { x }, refs: new Set(), secretsOk: false });

test("bool() reads a yes or no however it was written, and calls anything else neither", () => {
  for (const x of [true, 1, "true", " TRUE ", "Yes", "1"]) assert.equal(run("bool(x)", x), true, JSON.stringify(x));
  for (const x of [false, 0, "false", "False", "no", "0"]) assert.equal(run("bool(x)", x), false, JSON.stringify(x));
  for (const x of [undefined, null, "", "n/a", "unknown", 2, -1, NaN, [], [true], {}, { toString: 1 }, "truee"]) {
    assert.equal(run("bool(x)", x), null, String(JSON.stringify(x)));
    assert.deepEqual([run("bool(x) == true", x), run("bool(x) == false", x), run("bool(x) != true", x)], [false, false, true]);
  }
});

test("the trap bool() is for: the text false is truthy on its own", () => {
  assert.deepEqual([run("!x", "false"), run("bool(x) == false", "false")], [false, true]);
});

test("num() reads numbers and numeric text, never blank text or true and false as 0 or 1", () => {
  assert.deepEqual([7, 0, "7", " 7.5 ", "-2", "1e3"].map((x) => run("num(x)", x)), [7, 0, 7, 7.5, -2, 1000]);
  for (const x of ["", " ", "\t\n", true, false, null, undefined, "n/a", "90%", [], [3], {}]) {
    assert.ok(Number.isNaN(run("num(x)", x)), String(JSON.stringify(x)));
    assert.deepEqual([run("num(x) >= 0", x), run("num(x) < 1", x)], [false, false]);
  }
});
