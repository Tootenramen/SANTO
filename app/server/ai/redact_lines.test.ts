// Redaction runs over JSON text, where a line break is the two characters backslash and n. The letter must not glue
// itself to what follows: a pattern that wants a word boundary then misses, and the value reaches the model in the clear.
import { test } from "node:test";
import assert from "node:assert/strict";
import { depseudonymize, pseudonymize } from "./redact.ts";

// Made-up values, assembled so that no scanner takes this file for a leak.
const VALUES = [
  "r.patel@corp.example", "10.0.0.7", "AKIA" + "ABCDEFGHIJKLMNOP", "ghp_" + "a1B2".repeat(6), "xoxb-" + "1234567890-abcdefghij",
  "fe80::1ff:fe23:4567:890a", "00:1b:44:11:3a:b7", "4111 1111 1111 1111", "078-05-1120", "415-555-0132",
];

test("a value at the start of a line or after a tab is redacted whole, and the JSON stays readable", () => {
  for (const value of VALUES) {
    for (const sep of ["\n", "\t", "\r\n"]) {
      const event = { line: `first${sep}${value}${sep}last` };
      const map = new Map<string, string>();
      const out = pseudonymize(JSON.stringify(event), "salt", map).text;
      const label = `${JSON.stringify(sep)} ${value}`;
      assert.ok(!out.includes(value), `${label}: sent in the clear as ${out}`);
      assert.deepEqual([...map.values()].map((v) => v.trim()), [value], label);
      assert.doesNotThrow(() => JSON.parse(out), `${label}: ${out}`);
      assert.deepEqual(JSON.parse(depseudonymize(out, map)), event, label);
    }
  }
});

test("JSON written after some words is read the same way, and long runs of backslashes cost little", () => {
  for (const lead of ["Summarize this event: ", "Event from hook edr\n"]) {
    const out = pseudonymize(lead + JSON.stringify({ log: "denied\n10.0.0.7" }), "salt").text;
    assert.ok(!out.includes("10.0.0.7"), out);
  }
  for (const hostile of [`{"a":"${"\\".repeat(1_000_001)}`, `{"a":"${"\\n".repeat(500_000)}`, '{"'.repeat(500_000)]) {
    const t0 = performance.now();
    assert.equal(pseudonymize(hostile, "salt").text, hostile);
    assert.ok(performance.now() - t0 < 2000, `${Math.round(performance.now() - t0)} ms`);
  }
});

test("JSON kept as a string inside JSON: its line breaks are read too, and nothing redacted before is touched again", () => {
  for (const value of VALUES) {
    const event = { Message: JSON.stringify({ log: `first\n${value}\nlast` }) };
    const map = new Map<string, string>();
    const out = pseudonymize(JSON.stringify(event), "salt", map).text;
    // The address-like ones may keep the escape's letter on the first reading, but none may go as it was.
    assert.ok(!out.includes(value), `${value}: sent in the clear as ${out}`);
    assert.deepEqual(JSON.parse(depseudonymize(out, map)), event, value);
  }
  // A typed backslash looks the same there. Reading twice only ever hides more.
  const map = new Map<string, string>();
  const event = { u: "CORP\\tsmith@corp.example", log: `token=[kept] secret: ${"Zz9".repeat(12)}`, path: "C:\\temp\\10.0.0.7" };
  const out = pseudonymize(JSON.stringify(event), "salt", map).text;
  assert.ok(!out.includes("smith@") && !out.includes("10.0.0.7") && !out.includes("Zz9Zz9"), out);
  assert.deepEqual(JSON.parse(depseudonymize(out, map)), event);
});

test("a real backslash is not a line break, a secret ends where its line ends, and plain text is left as it was", () => {
  const seen = (text: string) => { const map = new Map<string, string>(); pseudonymize(text, "salt", map); return [...map.values()]; };
  // In JSON a typed backslash is written twice: the letter after it belongs to the name.
  assert.deepEqual(seen(JSON.stringify({ u: "CORP\\tsmith@corp.example" })), ["tsmith@corp.example"]);
  assert.deepEqual(seen(JSON.stringify({ u: "CORP\\\nr.patel@corp.example" })), ["r.patel@corp.example"]);
  // Text that is not JSON is not unescaped: here the backslash is part of a Windows name.
  assert.deepEqual(seen("login CORP\\nancy@corp.example"), ["nancy@corp.example"]);
  assert.deepEqual(seen(JSON.stringify({ log: "password=hunter22\nuser=bob" })), ["hunter22"]);
  const odd = JSON.stringify({ t: "a\u2004b\u2008c\nd" });
  assert.equal(pseudonymize(odd, "salt").text, odd);
});
