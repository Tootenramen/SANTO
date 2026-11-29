// A sender chooses the text a chat escaper reads, and it runs on the loop ingress shares. Found by security 2026-11-29: the
// reference-link pattern of ESCAPES.any starts a try at every `^` under the m flag, which includes the places after U+2028
// and U+2029, while its label scan stops only at CR, LF or "]". "[" + U+2028 repeated then costs the square of the length:
// 128,000 characters took 9.4 s, against about 1 ms with CR/LF as the only line starts.
// Closed by core in f5ca5ad (a line starts only at the start or after CR / LF).
// The limit below is generous on purpose: a linear escaper is hundreds of times under it. Never remove a case to get green.
import test from "node:test";
import assert from "node:assert/strict";
import { ESCAPES } from "../packs/escape.ts";

const SIZE = 64_000, LIMIT_MS = 600;
const cost = (s: string) => { const t = performance.now(); ESCAPES.any(s); return performance.now() - t; };
const fill = (unit: string) => unit.repeat(SIZE / unit.length);

test("chat escape cost: control, ordinary lines of \"[\" are quick and a reference definition is still broken", () => {
  assert.ok(cost(fill("[\n")) < LIMIT_MS);
  for (const s of ["[ref]: https://a.example", "text\r\n  [ref]: https://a.example", "[a b]: https://a.example"]) assert.notEqual(ESCAPES.any(s), s, JSON.stringify(s));
});

for (const [name, unit] of [["U+2028", "[ "], ["U+2029", "[ "]] as const)
  test(`chat escape cost: "[" and ${name} repeated does not cost the square of its length`, () => {
    const ms = cost(fill(unit));
    assert.ok(ms < LIMIT_MS, `${Math.round(ms)} ms for ${SIZE} characters`);
  });
