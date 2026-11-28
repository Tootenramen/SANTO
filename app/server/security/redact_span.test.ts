// Span-preserving JSON redaction: same meaning as fieldredact.ts's redactFields, but every byte outside a redacted value is kept.
import test from "node:test";
import assert from "node:assert/strict";
import { redactJsonText, REDACTED_TOKEN } from "./redact_span.ts";
import { redactFields } from "../hooks/fieldredact.ts";

test("redact_span: only the redacted values change; big integers, number spelling, escapes and spacing survive", () => {
  const raw = '{ "alert_id": 9007199254740993123, "score": 1.10, "e": 1E3,\n  "user": {"password" : "hunter2", "name": "caf\\u00e9"}, "tags": ["a","b"] }';
  const r = redactJsonText(raw, ["user.password"])!;
  assert.equal(r.count, 1);
  assert.equal(r.text, raw.replace('"hunter2"', REDACTED_TOKEN), "byte-identical except the one value");
  assert.equal(redactJsonText(raw, ["nope.x"])!.text, raw, "no match: the input comes back unchanged");
});

test("redact_span: wildcards, arrays, nested objects and arrays as redacted values, escaped and duplicate keys", () => {
  const raw = '{"cards":[{"number":"4111","exp":"12/30"},{"number":{"a":[1,2]},"exp":"01/31"}],"pass\\u0077ord":"x","k":"v","k":"w","list":[[1,2],[3]]}';
  const r = redactJsonText(raw, ["cards.*.number", "password", "k", "list.1"])!;
  const v = JSON.parse(r.text) as Record<string, unknown>;
  assert.deepEqual((v.cards as { number: string }[]).map((c) => c.number), ["[redacted]", "[redacted]"]);
  assert.equal(v.password, "[redacted]", "keys compare after unescaping");
  assert.ok(!r.text.includes('"v"') && !r.text.includes('"w"'), "every duplicate occurrence is redacted, not just the one JSON.parse keeps");
  assert.deepEqual(v.list, [[1, 2], "[redacted]"]);
  assert.equal(r.count, 6);
  assert.equal(redactJsonText(r.text, ["k"])!.count, 0, "already-redacted values are not counted again");
});

test("redact_span: not JSON, or a scalar top level, is refused (the caller drops the body); deep nesting does not overflow", () => {
  for (const t of ["", "not json", "\"str\"", "42", "null", "{\"a\":1", "{\"a\":1}x"]) assert.equal(redactJsonText(t, ["a"]), undefined, t);
  const deep = "[".repeat(200_000) + "]".repeat(200_000);
  let parses = true; try { JSON.parse(deep); } catch { parses = false; }
  if (parses) {
    assert.equal(redactJsonText(deep, ["x"])!.text, deep, "no live path: skipped iteratively, unchanged");
    assert.equal(redactJsonText(deep, ["0.0.0.0"])!.text, "[[[[" + REDACTED_TOKEN + "]]]]", "index paths reach into nested arrays");
  }
  const wide = `{"a":${"[".repeat(50_000)}${"]".repeat(50_000)},"secret":"s"}`;
  assert.equal(redactJsonText(wide, ["secret"])!.count, 1, "a deep sibling is skipped iteratively");
});

test("redact_span: agrees with redactFields on 3000 random documents (same meaning, fewer changed bytes)", () => {
  let seed = 20261027;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
  const KEYS = ["a", "b", "pw", "x-y", "$k", "0", "1"];
  const gen = (d: number): unknown => {
    const t = rnd(d > 3 ? 4 : 7);
    if (t === 0) return rnd(1000) - 500;
    if (t === 1) return ["s", "", "é", "[redacted]", " "][rnd(5)];
    if (t === 2) return [true, false, null][rnd(3)];
    if (t === 3) return rnd(100) / 7;
    if (t === 4) return Array.from({ length: rnd(4) }, () => gen(d + 1));
    const o: Record<string, unknown> = {};
    for (let k = rnd(5); k > 0; k--) o[KEYS[rnd(KEYS.length)]!] = gen(d + 1);
    return o;
  };
  const SEGS = ["a", "b", "pw", "*", "0", "1", "x-y"];
  for (let n = 0; n < 3000; n++) {
    const doc = rnd(2) ? { root: gen(1), pw: gen(2) } : [gen(1), gen(1)];
    const text = rnd(2) ? JSON.stringify(doc) : JSON.stringify(doc, null, rnd(3));
    const paths = Array.from({ length: 1 + rnd(3) }, () => Array.from({ length: 1 + rnd(3) }, () => SEGS[rnd(SEGS.length)]!).join("."));
    const span = redactJsonText(text, paths)!;
    const ref = redactFields(JSON.parse(text), paths);
    assert.deepEqual(JSON.parse(span.text), ref.value, `doc ${n} paths ${paths.join(",")}: ${text}`);
    assert.ok(span.count <= ref.count && (span.count > 0) === (ref.count > 0), `doc ${n} count ${span.count} vs ${ref.count}`); // overlapping paths: redactFields counts a child and its parent
  }
});
