// SEC-6 fuzzer contract: hostile event JSON can never make evalExpr throw anything but ExprError, and comparisons keep
// JS semantics for numbers and strings while refusing to coerce objects.
import test from "node:test";
import assert from "node:assert/strict";
import { evalExpr, ExprError } from "./expr.ts";

const ev = (src: string, body: unknown) => evalExpr(src, { scope: { event: { body } }, refs: new Set(), secretsOk: false });

test("operators and functions on hostile objects: false or ExprError, never TypeError", () => {
  const hostile = JSON.parse('{"toString":1,"valueOf":1,"a":{"toString":1}}');
  for (const src of ["event.body < 1", "event.body >= 'a'", "event.body.a < event.body", "event.body in 'abc'", "'abc' contains event.body", "lower(event.body)", "num(event.body)", "startswith(event.body, 'x')", "urlencode(event.body)"]) {
    try { const v = ev(src, hostile); assert.ok(v === false || typeof v === "string" || typeof v === "number" || typeof v === "boolean", src); } catch (e) { assert.ok(e instanceof ExprError, `${src}: ${(e as Error).constructor.name}`); }
  }
  assert.equal(ev("urlencode(event.body)", "\ud800x"), "%EF%BF%BDx", "a lone surrogate is made well-formed, not a URIError");
});

test("comparison semantics: numbers, strings, numeric strings as JS; null/bool/objects never order", () => {
  const cases: [string, unknown, boolean][] = [
    ["event.body > 50", 70, true], ["event.body > 50", "70", true], ["event.body < 50", "70", false], ["event.body > 'b'", "c", true],
    ["event.body > 50", "abc", false], ["event.body < 1", null, false], ["event.body < 1", true, false], ["event.body >= 0", [1], false],
  ];
  for (const [src, body, want] of cases) assert.equal(ev(src, body), want, `${src} with ${JSON.stringify(body)}`);
});
