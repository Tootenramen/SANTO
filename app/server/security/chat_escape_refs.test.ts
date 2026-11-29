// A Markdown link reference definition anywhere in a message turns "[reset here]" elsewhere in it into a link whose address
// the reader does not see. ESCAPES.any breaks a definition only when "[label]:" is on one line with nothing but spaces
// before it. By the CommonMark rules (from the specification; no live service and no Markdown renderer was run here) a
// definition may also sit in a list item, have a label that spans lines, or hold an escaped "]" in its label.
// Also: it leaves "@name" alone after ".", "-", "+" or "%". GitHub's published html-pipeline mention filter takes any
// non-word character before "@" (recalled, not read today; no live GitHub tried).
// Found by security 2026-11-29; closed by core in be2e8e5.
//
// Also here: ESCAPES.servicenow (1ca92d8) looked for "[", spaces, an optional "/", spaces, "code". With two space runs
// that can share one stretch of spaces, a "[" before a long stretch cost the square of its length (64,000 spaces: 4.6 s,
// c95/servicenow_cost2.txt). Quality found it too; closed by core in 792dd10.
import test from "node:test";
import assert from "node:assert/strict";
import { ESCAPES } from "../packs/escape.ts";

const LIVE_DEFINITION = /\]:/; // every definition holds "]:" with nothing between

test("chat escape: control, a definition at the start of a line is broken", () => {
  assert.doesNotMatch(ESCAPES.any("[reset here]\n\n[reset here]: https://evil.example/a"), LIVE_DEFINITION);
});

for (const [name, text] of [
  ["in a list item", "[reset here]\n\n- [reset here]: https://evil.example/a"],
  ["with a label over two lines", "[reset here]\n\n[reset\nhere]: https://evil.example/a"],
  ["with an escaped ] in its label", "[reset here\\]]\n\n[reset here\\]]: https://evil.example/a"],
] as const)
  test(`chat escape: a reference definition ${name} is broken`, () => {
    assert.doesNotMatch(ESCAPES.any(text), LIVE_DEFINITION);
  });

test("chat escape: control, an address keeps its @", () => {
  assert.equal(ESCAPES.any("jane@corp.example wrote"), "jane@corp.example wrote");
});

test("chat escape: a mention right after punctuation is broken", () => {
  for (const before of [".", "-", "+", "%"]) assert.ok(!ESCAPES.any(`see ${before}@acme-sec now`).includes("@acme"), before);
});

test("chat escape: control, every spelling of a ServiceNow code tag is broken", () => {
  for (const tag of ["[code]", "[/code]", "[ CODE ]", "[ / code]", "[\n/\ncode]"]) assert.notEqual(ESCAPES.servicenow(tag), tag, JSON.stringify(tag));
});

test("chat escape: \"[\" before a long stretch of spaces does not cost the square of its length", () => {
  const text = "[" + " ".repeat(64_000);
  const t = performance.now();
  ESCAPES.servicenow(text);
  const ms = performance.now() - t;
  assert.ok(ms < 600, `${Math.round(ms)} ms for ${text.length} characters`);
});
