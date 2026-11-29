// Redaction runs over the whole event, on the loop the webhook listener shares: a rule that costs the square of the
// length lets one event stop SANTO. Every shape here is a run that some rule could start again inside.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pseudonymize } from "./redact.ts";

const UNITS = [
  // A name that may go on through an apostrophe must not start again after one (quality, on abf00a9).
  "a.'", "a-'", ".'", "a_'", "a%'", "a+'", "ñ.'", "a''", "''", "a#", "a#EXT#'", "'a", "a'.",
  // Something matched right after a "[", with no "]" to come.
  "[10.0.0.1 ", "[a@bc.de ", "[token: abcdefgh ", "[",
  "-----BEGIN PRIVATE KEY----", "-BEGIN PRIVATE KEY-", "basic ", "basic QUFB ", "{ ", '{"a"', "\\n", "\\\\n", "\\\\\\\\",
  // What the second reading decodes: encodings whole, cut short, and ones that decode into the shapes above.
  "%", "%4", "%41", "%25", "%2525", "%C3", "%C3%A9", "%E2%80", "a.%27", "a%40", "%27a", "\\u", "\\u004", "\\u0041", "\\u0027a", "\\x4",
  "\\/", "\u001b[", "\u001b[1;", "\\u001b[1", "\\u001b[1m", "%1B%5B", "%1B[1",
  // The rules for secrets in command lines, headers and markup: each name with no secret, and with one never closed.
  'password="', "password='", 'password="a', 'password="\\\\', "--password ", '--password "', "ConvertTo-SecureString ", "-Force ",
  "curl ", "curl -u ", "curl -u a:", "sshpass -p ", "net user ", "net user a ", "net use ", "net use a ", "psexec -p ", "mysql ", "mysql -p",
  "secret>", "token>a", '"name":"password', '"name":"password","value":"', "cookie:", "cookie: a=", "authorization: token ",
  "?sig=", "hooks.slack.com/services/", "discord.com/api/webhooks/1/",
  // Many placeholders inside what a wider rule matches, or before text the second reading decodes.
  "cookie: a=https://u:p@h ", "https://u:p@h cookie: a=", '--password "https://u:p@h ', 'password="https://u:p@h ',
  "10.0.0.1%20", "https://u:p@h%3B", "cookie%3A%20a%3D10.0.0.1%3B", "10.0.0.1 %41", "cookie%3A a=https://u:p@h ",
  "token=https://u:p@h", "secret>https://u:p@h ",
  // A scheme before a secret, and the rescan of what a match took after the placeholder it started in.
  "token=bearer ", "token: ssws ", "token=bearer abcdefgh ", "bearer ", "bearer abcdefgh", "bearer.", "BEARER   ",
  "-----BEGIN PRIVATE KEY-----_token=abcd ", "-----BEGIN PRIVATE KEY-----.token=", "-----BEGIN PRIVATE KEY-----_", "-----BEGIN PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----%3Btoken%3Dabcd%3B",
  "authorization: bearer ", "authorization:bearer a", "authorization ", 'authorization"',
];

test("every shape costs in proportion to its length, as plain text, inside JSON and when it is read a second time", () => {
  for (const unit of UNITS) {
    // The last lead holds something encoded, so every shape is also read as decoded: what the first reading made of it
    // (a long row of placeholders, say) is what the second one then has to get through.
    for (const lead of ["=", '{"a":"', "%41 "]) {
      const text = lead + unit.repeat(Math.ceil(262_144 / unit.length));
      const t0 = performance.now();
      pseudonymize(text, "salt");
      const ms = performance.now() - t0;
      assert.ok(ms < 1500, `${JSON.stringify(unit)} after ${JSON.stringify(lead)}: ${Math.round(ms)} ms for ${text.length} characters`);
    }
  }
});
