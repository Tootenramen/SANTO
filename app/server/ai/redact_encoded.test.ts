// An encoding next to a value must not keep it from the rules: "src%3D10.0.0.7" has no word boundary before the 10, and
// "jane%40corp.example" has no @. What is found is hidden as it was written, so the text maps back exactly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { depseudonymize, pseudonymize } from "./redact.ts";

// Made-up values, assembled so that no scanner takes this file for a leak.
const VALUES = [
  "r.patel@corp.example", "10.0.0.7", "AKIA" + "ABCDEFGHIJKLMNOP", "ghp_" + "a1B2".repeat(6),
  "fe80::1ff:fe23:4567:890a", "00:1b:44:11:3a:b7", "4111111111111111", "078-05-1120", "415-555-0132",
];
const B = "\\";
const BEFORE = [
  "%3D", "%20", "%0A", "%22", "%253D", "%25253D", "%E2%80%9C",
  `${B}u003d`, `${B}u003c`, `${B}u0027`, `${B}${B}u003d`, `${B}x3d`,
  "\u001b[31m", "\u001b[1;32m", `${B}u001b[0m`, `${B}u001B[31m`, `${B}x1b[31m`, `${B}033[31m`, `${B}e[31m`, "%1B%5B31m",
  `${B.repeat(4)}n`, `${B.repeat(8)}t`,
];

/** What the model is sent, and the proof that nothing but the hidden values changed. */
function sent(text: string): string {
  const map = new Map<string, string>();
  const out = pseudonymize(text, "salt", map).text;
  assert.equal(depseudonymize(out, map), text, `does not map back: ${out}`);
  return out;
}

test("a value right after an encoding is hidden, as plain text and as a JSON event", () => {
  for (const value of VALUES) {
    for (const enc of BEFORE) {
      // The last one is JSON as another sender wrote it, with the encoding behind one backslash.
      for (const text of [`q=a${enc}${value} end`, JSON.stringify({ line: `a${enc}${value}`, n: 1 }), `{"line":"a${enc}${value}"}`]) {
        const out = sent(text);
        assert.ok(!out.includes(value), `${JSON.stringify(enc)} ${value}: sent in the clear as ${out}`);
      }
    }
  }
});

test("a value that is itself encoded is hidden: an address in a link, a password after an encoded =", () => {
  const cases: [string, string, string][] = [
    ["https://login.evil.example/a?u=r.patel%40corp.example&x=1", "r.patel", "https://login.evil.example/a?u=[EMAIL]&x=1"],
    ["u=r.patel%2540corp.example", "r.patel", "u=[EMAIL]"],
    [`mail ${B}u0072.patel${B}u0040corp.example now`, "patel", "mail [EMAIL] now"],
    ["u=jos%C3%A9%40corp.example", "corp.example", "u=[EMAIL]"],
    ["https://x.example/a?password%3Dhunter2pass&next=1", "hunter2pass", "https://x.example/a?password%3D[CRED]&next=1"],
    ["token%3A%20abcdef123456", "abcdef123456", "token%3A%20[CRED]"],
    [`https:${B}/${B}/admin:hunter2pass@db/x`, "hunter2pass", `https:${B}/${B}/[URLCRED]@db/x`],
    ["https%3A%2F%2Fadmin%3Ahunter2pass%40db%2Fx", "hunter2pass", "https%3A%2F%2F[URLCRED]%40db%2Fx"],
    ["phone=%2B1%20415%20555%200132;", "555", "phone=[PHONE];"],
  ];
  for (const [text, secret, want] of cases) {
    const out = sent(text);
    assert.ok(!out.includes(secret), `${text}: ${out}`);
    assert.equal(out.replace(/:[0-9a-f]{8}\]/g, "]"), want, text);
  }
});

test("text with encodings and nothing to hide is left exactly as it was", () => {
  for (const text of [
    "100% sure, 5%20 off, %zz %4 %C3 %E2%80 %FF%FE", `C:${B}temp${B}new${B}users ${B}u12 ${B}x ${B}`,
    "https://x.example/search?q=a%20b%3Dc&n=%E2%9C%93", "\u001b[31mred\u001b[0m", JSON.stringify({ path: "C:\\x41\\u0041", ok: "50%" }),
  ]) {
    assert.equal(sent(text), text);
  }
});

test("any mix of encodings and values maps back exactly, whatever falls next to what", () => {
  const bits = [...BEFORE, ...VALUES, "%", "%4", B, B + B, `${B}u`, '"', "{", "[", "]", ":", "=", " ", "a", "1", ".", "'", "@", "%40", "%27",
    "password", "token", "https://", "[IPV4:00000000]", "[CRED:", "\u2004", "😀", "%F0%9F%98%80", `${B}ud83d`, "\u001b["];
  let seed = 7;
  const random = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n;
  for (let run = 0; run < 4000; run++) {
    let text = random(2) ? '{"a":"' : "";
    for (let i = random(24); i >= 0; i--) text += bits[random(bits.length)];
    sent(text);
  }
});
