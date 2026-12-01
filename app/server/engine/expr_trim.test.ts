// packs' request: a raw `http` body has no schema, so a template guards it with a condition, and "   " passed `x != ''`.
import test from "node:test";
import assert from "node:assert/strict";
import { evalExpr } from "./expr.ts";

const run = (src: string, x?: unknown) => evalExpr(src, { scope: { x }, refs: new Set(), secretsOk: false });

test("trim takes spaces off both ends, and text with nothing to see in it becomes empty", () => {
  assert.equal(run("trim(x)", "  a b \r\n"), "a b");
  const invisible = [0x20, 0x09, 0x0a, 0xa0, 0x200b, 0x200e, 0x2060, 0xfeff, 0x0000, 0x007f].map((c) => String.fromCharCode(c));
  for (const x of ["", "   ", invisible.join(""), ...invisible, null, undefined]) assert.equal(run("trim(x)", x), "", JSON.stringify(x));
  for (const x of ["   ", null, undefined]) assert.equal(run("trim(x) != ''", x), false, JSON.stringify(x));
  assert.equal(run("trim(x) != ''", 0), true);
  assert.equal(run("trim(x)", 12), "12");
});

test("trim does not cut inside what it keeps, and a value is never asked for its own toString", () => {
  const joined = `a${String.fromCharCode(0x200d)}b`;
  assert.equal(run("trim(x)", ` ${joined} `), joined);
  assert.equal(run("trim(x)", { toString: 1 }), '{"toString":1}');
});
