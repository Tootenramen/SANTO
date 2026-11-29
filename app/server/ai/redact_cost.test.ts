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
  // More programs, headers and places that name a secret: the word alone, and with its switch and no value.
  "plink ", "plink -pw ", "winrs ", "winrs -p:", "freerdp ", "xfreerdp /p:", "cmdkey ", "cmdkey /pass:", "schtasks ", "schtasks /p ",
  "docker login ", "docker login -p ", "sqlcmd ", "sqlcmd -P ", "bcp -P ", "7z ", "7z -p", "zip ", "zip -P ", "smbclient ", "smbclient -U a",
  "smbclient -U a%", "lftp ", "lftp -u a,", "htpasswd ", "htpasswd -b ", "htpasswd -b -b ", "htpasswd -bbbbbbbb", "echo ", "echo a |sudo ",
  " -pass pass:", " -passin ", "x-auth-key: ", "x-auth-key:", "webhook.office.com/webhookb2/", "outlook.office.com/webhook/", "a-webhook.office.com",
  '<add key="', '<add key="password" value="', '"pass":"', '"pw":"a', "pass=", "pw=abcdef", "&pass=aaaa", "://a:b?", "://a:1?", "://a:#", "SG.aaaaaaaaaaaaaaaa.", "SG.",
  // A program rule's gap stops at the program's next mention: mentions it does not stop at, and ones almost one.
  '7z -p"', "net use-", "net1.exe use.", "7zz ", "mysqlx ", "curl.exe ", "a.zip.exe ",
];

/** The fastest of three runs, in ms. */
const fastest = (text: string) => Math.min(...[0, 1, 2].map(() => {
  const t0 = performance.now();
  pseudonymize(text, "salt");
  return performance.now() - t0;
}));

test("an event that names a program over and over costs about what the same event without the name costs", () => {
  // Measured against a control of the same length, so a slow or busy machine moves both. Without the gap's stop each
  // mention was scanned 300 characters on, and these took 4 to 6 times the control.
  // Each switch is followed by what no secret starts with, so neither side hides anything: only the search is timed.
  for (const [unit, control] of [['7z -p"', '7q -p"'], ["curl -u ", "kurl -u "], ['plink -pw ""', 'plonk -pw ""'], ['zip -P ""', 'zap -P ""']]) {
    const texts = [unit, control].map((u) => u.repeat(Math.ceil(2_097_152 / u.length)));
    for (const t of texts) assert.equal(pseudonymize(t, "salt").count, 0, JSON.stringify(t.slice(0, 40)));
    const [named, plain] = texts.map(fastest);
    assert.ok(named < plain * 2.5 + 50, `${JSON.stringify(unit)}: ${Math.round(named)} ms against ${Math.round(plain)} ms for ${JSON.stringify(control)}`);
  }
});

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
