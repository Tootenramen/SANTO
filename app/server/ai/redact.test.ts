// Pseudonymization proof: every credential and identifier shape below is replaced before text reaches a model, by the
// expected label; ordinary security-event values (timestamps, ports, counts, event ids, field names) are left alone so the
// analyst can still read them; placeholders map back only through trusted code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pseudonymize, depseudonymize, PLACEHOLDER } from "./redact.ts";

const labels = (s: string) => [...pseudonymize(s, "salt").text.matchAll(/\[([A-Z0-9]+):[0-9a-f]{8}\]/g)].map((m) => m[1]);
const out = (s: string) => pseudonymize(s, "salt").text;

test("credentials and identifiers are replaced, each by its label, and nothing of the secret survives", () => {
  const cases: [string, string[], string][] = [
    ["key AKIAIOSFODNN7EXAMPLE used", ["KEYID"], "AKIAIOSFODNN7EXAMPLE"],
    ["xoxb-EXAMPLE-CHAT-TOKEN-AbCdEfGh", ["SECRET"], "AbCdEfGh"],
    ["ghp_1234567890abcdefghijABCDEFGHIJ123456", ["SECRET"], "ghp_1234"],
    ["sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD", ["SECRET"], "abcdefghij"],
    ["AIzaSyA1234567890abcdefghijklmnopqrstu", ["SECRET"], "AIzaSy"],
    ["login password=Hunter2!x ok", ["CRED"], "Hunter2"],
    ['{"user":"bob","api_key": "k3y-value-77","token":"abc123xyz"}', ["CRED", "CRED"], "k3y-value"],
    [JSON.stringify({ note: '{"password": "Winter2026!"}' }), ["CRED"], "Winter2026"],
    ["https://svc:pa55w0rd@host.example/x", ["URLCRED"], "pa55w0rd"],
    ["SSN 123-45-6789 on file", ["SSN"], "123-45-6789"],
    ["push sent to +1 (415) 555-0132", ["PHONE"], "555-0132"],
    ["call 415.555.0132 now", ["PHONE"], "555.0132"],
    ["ceo@corp.example from 198.51.100.23", ["EMAIL", "IPV4"], "ceo@corp"],
    ["from 2001:db8:85a3:0:0:8a2e:370:7334 and fe80::1ff:fe23:4567:890a", ["IPV6", "IPV6"], "8a2e"],
    ["from 2001:db8::7 via ::1", ["IPV6", "IPV6"], "db8"],
    ["laptop 00:1A:2b:3C:4d:5E / 00-1a-2b-3c-4d-5f", ["MAC", "MAC"], "4d:5E"],
  ];
  for (const [input, want, secret] of cases) {
    assert.deepEqual(labels(input), want, input);
    assert.ok(!out(input).includes(secret), `${input} -> ${out(input)}`);
    const map = new Map<string, string>();
    assert.equal(depseudonymize(pseudonymize(input, "salt", map).text, map), input, "trusted code can map back");
  }
  assert.equal(out('{"api_key": "k3y-value-77"}').startsWith('{"api_key": "[CRED:'), true, "the key name stays readable");
});

test("ordinary event values are not redacted", () => {
  for (const s of [
    "2026-10-27T15:04:05Z", "port 443 and 8443", "failures: 23, succeeded_after: true", "evt_01HF9Z3K2M", '"token_type":"bearer"',
    "secret: no", "event id 4625 logon type 3", "build 1.2.3", "MFA push denied 5 times", "ticket INC-2026-10-27",
    "at 15:04:05 and 23:59:59.999", "std::vector and Foo::Bar",
  ]) assert.equal(out(s), s, s);
});

test("file hashes named as hashes stay readable; unnamed or secret-named hex stays hidden", () => {
  const sha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", sha1 = "da39a3ee5e6b4b0d3255bfef95601890afd80709", md5 = "d41d8cd98f00b204e9800998ecf8427e";
  for (const s of [`sha256: ${sha256}`, JSON.stringify({ file: { hashes: { md5, sha1 } } }), `{"TargetFileHash":"${sha256}"}`, `sha-1=${sha1}`,
    JSON.stringify({ note: JSON.stringify({ sha256 }) })]) assert.equal(out(s), s, s);
  assert.deepEqual(labels(`api: ${md5}`), ["TOKEN"], "unnamed 32-hex could be a key: hidden");
  assert.deepEqual(labels(`{"secret_hash_key": "${md5}"}`), ["TOKEN"], "a secret-named key wins over hash");
  assert.deepEqual(labels(`{"password_hash": "${sha256}"}`), ["TOKEN"]);
  assert.deepEqual(labels(`db_password=Hunter2!x slack_token: abcd1234`), ["CRED", "CRED"], "prefixed secret names");
  assert.deepEqual(labels(`{"sha256": "${sha256}x"}`), ["TOKEN"], "wrong length: not a hash");
  assert.deepEqual(labels(`{"dd_api_key": "${md5}"}`), ["CRED"]);
});

test("PLACEHOLDER recognises every label (the analyst blanks them so their hex never decides anything)", () => {
  const s = out("AKIAIOSFODNN7EXAMPLE password=Hunter2!x 123-45-6789 +1 (415) 555-0132 https://a:b@h.example/");
  assert.equal(s.replace(PLACEHOLDER, "").replace(/[^\[\]]/g, ""), "", s);
});
