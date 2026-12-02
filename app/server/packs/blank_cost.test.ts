// "Is there anything to see in this text?" is asked of values a sender controls (trim(), and a pack input that asks for
// at least one character). It must answer on the longest text one delivery can carry, not throw.
import test from "node:test";
import assert from "node:assert/strict";
import { blankInputs, isBlank } from "./schema.ts";
import { evalExpr } from "../engine/expr.ts";

const ZW = String.fromCharCode(0x200b); // zero-width space: nothing to see, and it makes the string two bytes a character
const LONGEST = 10_485_760; // the largest max_body a hook can have: a text body of one-byte control characters fills it
const CONTROLS = String.fromCharCode(1).repeat(LONGEST - 3) + ZW;

const trim = (v: string) => evalExpr("trim(event.v)", { scope: { event: { v } }, refs: new Set(), secretsOk: false });

test("the longest text with nothing to see in it is blank", () => {
  assert.equal(isBlank(CONTROLS), true);
  assert.equal(trim(CONTROLS), "");
  assert.deepEqual(blankInputs({ id: CONTROLS }, { type: "object", properties: { id: { type: "string", minLength: 1 } } }), ["input.id: blank"]);
});

test("one visible character at the end of it is not blank", () => {
  assert.equal(isBlank(CONTROLS + "x"), false);
  assert.equal((trim(CONTROLS + "x") as string).at(-1), "x");
});

test("what counts as blank", () => {
  const cp = (n: number) => String.fromCodePoint(n);
  for (const s of ["", "   ", "\t\r\n", ZW, cp(0x00ad), cp(0xfeff), cp(0xe0041), " " + cp(0) + cp(0x2060)]) assert.equal(isBlank(s), true, JSON.stringify(s));
  for (const s of ["a", " a ", ZW + "a", cp(0xe0041) + "a", cp(0xd800), "."]) assert.equal(isBlank(s), false, JSON.stringify(s));
});
