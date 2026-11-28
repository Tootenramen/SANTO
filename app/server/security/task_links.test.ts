// PAR-9 end-user task links are capabilities: whoever holds `/task/<id>#t=<token>` can answer the task as the end user.
// Run records are readable by every viewer, so the token must be masked in EVERY encoding a step can record it in. Pack URLs
// percent-encode each interpolated value (engine.ts packUrl), form bodies are form-encoded (Twilio/Mailgun-style notify packs),
// and urlencode() exists in the expression language; in all of those the link's '/' '#' '=' are encoded.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { maskTaskLinks } from "../store/tasks.ts";

const token = randomBytes(24).toString("base64url");
const link = `https://hooks.example/task/tsk_0123456789abcdef#t=${token}`;
const ENCODINGS: [string, string][] = [
  ["plain", link],
  ["JSON-escaped", JSON.stringify({ text: `Was this you? ${link}` })],
  ["percent-encoded (pack URL / urlencode())", `https://api.sms.example/send?to=1&body=${encodeURIComponent(`Was this you? ${link}`)}`],
  ["form-encoded body", new URLSearchParams({ To: "+15550100", Body: `Was this you? ${link}` }).toString()],
  ["percent-encoded, lowercase hex", encodeURIComponent(link).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())],
  ["percent-encoded inside JSON", JSON.stringify({ url: `https://x.example/?u=${encodeURIComponent(link)}` })],
];

// Found by security 2026-10-27 (the 4 encoded forms leaked), fixed by core 890745c: the token is masked by value.
for (const [name, recorded] of ENCODINGS) {
  test(`task links: the token is masked in a ${name} record`, () => {
    assert.ok(recorded.includes(token), "precondition: the encoding keeps the token verbatim (base64url is unreserved)");
    assert.equal(maskTaskLinks(recorded).includes(token), false, `token survived masking: ${maskTaskLinks(recorded).slice(0, 160)}`);
  });
}
