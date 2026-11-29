// Two rules over the same characters. The wider one must not give up because a part of what it covers is hidden already:
// the rest of a password or a session cookie went to the model as written (a cookie beside a link with a password in
// it was enough). All values here are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pseudonymize, depseudonymize, PLACEHOLDER } from "./redact.ts";

const COOKIE = "Zq81mmdemo4410xx", PW = "pwdemo77", TAIL = "tail4410";
const KEY = "-----BEGIN PRIVATE KEY----- MIIBdemo -----END PRIVATE KEY-----";

/** None of the secrets may be left, and what is sent must map back to exactly what arrived. */
function hidden(text: string, ...secrets: string[]): string {
  const map = new Map<string, string>();
  const out = pseudonymize(text, "salt", map).text;
  for (const s of secrets) assert.ok(text.includes(s) && !out.includes(s), `${s} left in ${out}`);
  assert.equal(depseudonymize(out, map), text, `does not map back: ${out}`);
  return out;
}

test("a cookie, a quoted or marked-up password around a link with a password in it is hidden whole", () => {
  for (const back of [`sid=${COOKIE}; back=https://u1:${PW}@host.example/x`, `back=https://u1:${PW}@host.example/x; sid=${COOKIE}`]) {
    assert.match(hidden(`Cookie: ${back}`, COOKIE, PW), /^Cookie: \[CRED:[0-9a-f]{8}\]$/);
  }
  hidden(JSON.stringify({ password: `see https://u1:${PW}@host.example then ${COOKIE}` }), COOKIE, PW);
  hidden(`<Password>Zq81 https://u1:${PW}@host.example ${TAIL}</Password>`, "Zq81", TAIL, PW);
  hidden(`--password "Zq81demo https://u1:${PW}@host.example ${TAIL}"`, "Zq81demo", TAIL, PW);
  hidden(JSON.stringify({ password: `Zq81demo ${KEY} ${TAIL}` }), "Zq81demo", TAIL, "MIIBdemo");
});

test("what follows a hidden key directly, in the same value, is hidden with it", () => {
  // A placeholder reads "[SECRET:", which is not a field name: what came after it was swallowed with it, unread.
  hidden(`${KEY}.token=${COOKIE}`, COOKIE, "MIIBdemo");
  hidden(`${KEY}%4etoken=${COOKIE}`, COOKIE, "MIIBdemo");
  assert.match(hidden(`token=${KEY}Zq81${TAIL}`, TAIL, "MIIBdemo"), /^token=\[CRED:[0-9a-f]{8}\]$/);
});

test("encoded: overlapping matches are hidden as one, whichever reading found the first", () => {
  // Both found by the second reading.
  hidden(`Cookie%3A%20sid%3D${COOKIE}%3B%20back%3Dhttps%3A%2F%2Fu1%3A${PW}%40host.example`, COOKIE, PW);
  hidden(`q=%22password%22%3A%20%22Zq81demo%20https%3A%2F%2Fu1%3A${PW}%40host.example%20${TAIL}%22`, "Zq81demo", TAIL, PW);
  // The first reading took a piece out of the middle of an encoded cookie: the rest is still part of the cookie.
  hidden(`Cookie%3A%20a%3D1%3B%20r%3Dhttps://u1:${PW}@host.example%3B%20sid%3D${COOKIE}`, COOKIE, PW);
  hidden(`Cookie%3A%20ip%3D%2010.0.0.7%3B%20ip 10.0.0.8%3B%20sid%3D${COOKIE}`, COOKIE);
});

test("a placeholder that a tool argument may carry never stands for text that held another one", () => {
  const CARRIABLE = /^\[(?:KEYID|EMAIL|IPV4|IPV6|MAC|PHONE|TOKEN):/;
  for (const text of [`Cookie: sid=${COOKIE}; r=https://u1:${PW}@h.example`, `token=${KEY}${TAIL}`, `Cookie%3A%20sid%3D${COOKIE}%3B%20ip%3D%2010.0.0.7`,
    `src%3D10.0.0.113 4111 1111 1111 1111`, `to%3Djane%40corp.example%20from 10.0.0.7%20key AKIAABCDEFGHIJKLMNOP`]) {
    const map = new Map<string, string>();
    pseudonymize(text, "salt", map);
    for (const [ph, original] of map) {
      assert.equal(original.search(PLACEHOLDER), -1, `${ph} maps to text with a placeholder in it: ${original}`);
      if (CARRIABLE.test(ph)) assert.ok(!original.includes(PW) && !original.includes(COOKIE), `${ph} maps to a credential: ${original}`);
    }
  }
});

test("a placeholder the sender typed is the sender's own text", () => {
  hidden(`Cookie: a=[SECRET:0a1b2c3d]; sid=${COOKIE}`, COOKIE);
  const typed = "seen [IPV4:0a1b2c3d] today";
  assert.equal(pseudonymize(typed, "salt").text, typed);
});

test("after a secret-named key, a scheme word is not the secret: the credential behind it goes too", () => {
  for (const text of [`token=Bearer ${COOKIE}`, `access_token: Bearer ${COOKIE}`, `x-auth-token: bearer ${COOKIE}`, `secret: SSWS ${COOKIE}`,
    `apikey=ApiKey ${COOKIE}`, `client_secret=Basic ${COOKIE}`, JSON.stringify({ token: `Bearer ${COOKIE}` }), JSON.stringify({ Authorization: `bearer ${COOKIE}` }),
    `Authorization: BEARER ${COOKIE}`]) hidden(text, COOKIE);
  // After the header's name a value with no digit goes too.
  hidden(JSON.stringify({ Authorization: "bearer opaquevaluehere" }), "opaquevaluehere");
  hidden("proxy-authorization: bearer opaquevaluehere", "opaquevaluehere");
  for (const text of ["the bearer instruments were counted", "a bearer certificate is not a password"]) assert.equal(pseudonymize(text, "salt").text, text);
});
