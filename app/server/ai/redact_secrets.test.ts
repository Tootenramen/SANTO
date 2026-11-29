// A pasted private key and a Basic authorization header are credentials: neither may reach a model. All values are
// made up and assembled here, so that no scanner takes this file for a leak.
import { test } from "node:test";
import assert from "node:assert/strict";
import { depseudonymize, pseudonymize } from "./redact.ts";

const line = (n: number) => Array.from({ length: 64 }, (_, i) => "Ab3+/dEf9"[(i * 7 + n) % 9]).join("");
const BODY = [1, 2, 3].map(line);
const pem = (kind: string, ended = true) => [`-----BEGIN ${kind}PRIVATE KEY-----`, ...BODY, ...(ended ? [`-----END ${kind}PRIVATE KEY-----`] : [])].join("\n");
const readable = (out: string, secret: string) => { for (let i = 0; i + 12 <= secret.length; i++) if (out.includes(secret.slice(i, i + 12))) return true; return false; };

test("a private key is hidden as one secret, in a field, in plain text, two strings deep and cut short", () => {
  for (const kind of ["", "RSA ", "EC ", "OPENSSH ", "ENCRYPTED "]) {
    for (const ended of [true, false]) {
      const key = pem(kind, ended);
      // private_key is also a secret-named field (a cloud service account file): that rule stops at the first space.
      for (const text of [key, JSON.stringify({ file: key }), JSON.stringify({ private_key: key }),JSON.stringify({ Message: JSON.stringify({ file: key }) })]) {
        const map = new Map<string, string>();
        const out = pseudonymize(text, "salt", map).text;
        assert.ok(!BODY.some((b) => readable(out, b)), `${kind}${ended}: ${out.slice(0, 200)}`);
        assert.ok([...map.keys()].some((k) => k.startsWith("[SECRET:")), out);
        assert.equal(depseudonymize(out, map), text);
      }
    }
  }
  // What follows the end line is kept.
  assert.match(pseudonymize(`${pem("RSA ")}\nuploaded by deploy job`, "salt").text, /uploaded by deploy job$/);
});

test("a Basic authorization value is hidden, and the English word after 'basic' is not", () => {
  const value = Buffer.from("svc-backup:" + "Winter2026!x").toString("base64");
  for (const text of [`GET / 200 Authorization: Basic ${value}`, JSON.stringify({ headers: { authorization: `Basic ${value}` } }), `curl -H "authorization: basic ${value}"`]) {
    const map = new Map<string, string>();
    const out = pseudonymize(text, "salt", map).text;
    assert.ok(!readable(out, value), out);
    assert.equal(depseudonymize(out, map), text);
  }
  for (const words of ["Basic authentication is disabled", "basic configuration review", "Basic information"]) assert.equal(pseudonymize(words, "salt").text, words);
});

test("many key headers and long runs after them cost little", () => {
  assert.doesNotThrow(() => pseudonymize(`-----BEGIN PRIVATE KEY-----${"A".repeat(4_000_000)}`, "salt"));
  for (const unit of ["-----BEGIN PRIVATE KEY-----","-----BEGIN PRIVATE KEY-----AAAA", "-----BEGIN ", "-", "Basic AAAAAAAAAAAA ", "Basic "]) {
    const hostile = unit.repeat(Math.ceil(1_000_000 / unit.length));
    const t0 = performance.now();
    pseudonymize(hostile, "salt");
    assert.ok(performance.now() - t0 < 2000, `${JSON.stringify(unit)} ${Math.round(performance.now() - t0)} ms`);
  }
});
