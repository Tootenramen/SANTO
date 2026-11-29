// Three redaction rules that could be switched off with every redaction test still green (found by switching off each rule
// in turn, 2026-11-29): a bearer value quoted in free text, either spelling, and a JWT on its own. The values are short on
// purpose: a long one is hidden by the catch-all TOKEN rule as well.
import test from "node:test";
import assert from "node:assert/strict";
import { pseudonymize } from "../server/ai/redact.ts";

const out = (s: string) => pseudonymize(s, "salt").text;

test("a Bearer value quoted in a log line, with no header name and no digit, is hidden", () => {
  assert.match(out("proxy refused Bearer qWeRtYuIoPaSdF twice"), /^proxy refused \[BEARER:[0-9a-f]{8}\] twice$/);
});

test("a lower-case or upper-case bearer value with a digit is hidden; the English word is left alone", () => {
  assert.match(out("proxy refused bearer ab12cd34ef twice"), /^proxy refused \[BEARER:[0-9a-f]{8}\] twice$/);
  assert.match(out("proxy refused BEARER ab12cd34ef twice"), /^proxy refused \[BEARER:[0-9a-f]{8}\] twice$/);
  assert.equal(out("the bearer instruments were counted"), "the bearer instruments were counted");
});

test("a short JWT on its own is hidden whole", () => {
  assert.match(out("seen: eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl end"), /^seen: \[JWT:[0-9a-f]{8}\] end$/);
});

// Two readings can claim overlapping stretches: here "%3A%3A10" reads as an IPv6 address and the address after it starts
// inside that. Both are hidden, all of both (found by search against the rule's mutant, which sent the rest as written).
test("where a second match starts inside the first and runs past it, none of the rest is sent", () => {
  assert.match(out("src=%3A%3A10.0.0.7"), /^src=\[(?:IPV4|IPV6):[0-9a-f]{8}\]$/);
  assert.match(out("n=:%3A4111 1111 1111 1111"), /^n=\[(?:CARD|IPV6):[0-9a-f]{8}\]$/);
});

// An agent may pass an address placeholder as a tool argument and may never pass a credential's. Where a credential and an
// address claim the same stretch, the stretch is labelled as the credential.
test("a stretch that both a bearer value and an address claim is labelled as the credential", () => {
  assert.match(out("Bearer%20%2010.0.0.7"), /^\[BEARER:[0-9a-f]{8}\]$/);
  assert.match(out("n=:%3A4111 1111 1111 1111"), /^n=\[CARD:[0-9a-f]{8}\]$/);
});

// One call hides a repeated value from a cache. The same text can be a password in one place and an address in another,
// and each place keeps its own label: a password must not reach the model labelled as an email address.
test("a value hidden under two labels in one text keeps both", () => {
  const seen = out("mail jane@corp.example failed, password=jane@corp.example");
  assert.match(seen, /^mail \[EMAIL:[0-9a-f]{8}\] failed, password=\[CRED:[0-9a-f]{8}\]$/);
});
