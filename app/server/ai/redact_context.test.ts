// Secrets that no "key=value" announces: in command lines, headers, markup, links, and in quotes with spaces. The
// secret is hidden and the rest stays, because what was run is the evidence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { depseudonymize, pseudonymize } from "./redact.ts";

/** What the model is sent, with each placeholder cut to its label, and the proof that the text maps back exactly. */
function sent(text: string): string {
  const map = new Map<string, string>();
  const out = pseudonymize(text, "salt", map).text;
  assert.equal(depseudonymize(out, map), text, `does not map back: ${out}`);
  return out.replace(/:[0-9a-f]{8}\]/g, "]");
}

// Made-up secrets, assembled so that no scanner takes this file for a leak. X marks where the secret goes.
const S = "Sup3r" + "Hunter!7";
const HIDDEN = [
  "mysqldump --user root --password X db", "tool --api-key X --verbose", "tool --client-secret=X",
  'New-LocalUser -Name x -Password "X"', 'run --password "two words X" now', "run -Password 'two words X' now",
  'ConvertTo-SecureString "X" -AsPlainText -Force', "ConvertTo-SecureString -String 'X' -AsPlainText -Force",
  "curl -u admin:X https://x.example/", 'curl -k -s --user "admin:X" https://x.example/', "curl -uadmin:X https://x.example/",
  "sshpass -p X ssh root@host", "net user backdoor X /add", "net1 user backdoor X /add /domain",
  "net use \\\\fs01\\c$ X /user:corp\\admin", "psexec \\\\host -u corp\\admin -p X cmd", "mysql -u root -pX",
  "<Password>X</Password>", '<Data Name="Password">X</Data>', '{"name":"password","value":"X"}',
  '{"key": "DB_PASSWORD", "value": "X"}', '{"name":"Authorization","value":"Token Xabcdef"}',
  "Authorization: Token Xabcdef", "Authorization: ApiKey Xabcdef", "Authorization: SSWS 00abcDEFX",
  "Cookie: session=Xabc; theme=dark", "Set-Cookie: sid=Xabc; HttpOnly",
  "https://a.blob.example/c?sv=2022&sig=Ab3Xxx%3D", "AccountName=a;AccountKey=Ab3+X/zz==;", "SharedAccessKey=Ab3+X/zz=",
  'password="two words X"', "client_secret: 'two words X'", '{"password":"abcd;X"}', '{"secret":"ab cd X"}', "passcode=X",
];

test("a secret in a command line, a header, markup, a link or quotes is hidden, as plain text and in a JSON event", () => {
  for (const shape of HIDDEN) {
    const text = shape.replace("X", S);
    for (const t of [text, JSON.stringify({ cmd: text }), JSON.stringify({ Message: JSON.stringify({ cmd: text }) })]) {
      const out = sent(t);
      assert.ok(!out.includes(S) && !out.includes("Hunter"), `sent in the clear: ${out}`);
    }
  }
});

test("only the secret goes: the command, the account and the switches stay readable", () => {
  const cases: [string, string][] = [
    [`curl -u admin:${S} https://x.example/a`, "curl -u admin:[CRED] https://x.example/a"],
    [`net user backdoor ${S} /add`, "net user backdoor [CRED] /add"],
    [`psexec -u admin -p ${S} cmd.exe`, "psexec -u admin -p [CRED] cmd.exe"],
    [`<Data Name="Password">${S}</Data><Data Name="User">bob</Data>`, '<Data Name="Password">[CRED]</Data><Data Name="User">bob</Data>'],
    [`run --password "a b ${S}" --user bob`, 'run --password "[CRED]" --user bob'],
    [`https://hooks.slack.com/services/T0AAAAAA/B0BBBBBB/${"x1Y2".repeat(6)}`, "https://hooks.slack.com/services/[SECRET]"],
    [`https://discord.com/api/webhooks/1234567890/${"x1Y2".repeat(6)}`, "https://discord.com/api/webhooks/1234567890/[SECRET]"],
    // Found only once decoded: the same rules, and the same part kept.
    [`curl%20-u%20admin%3A${S}%20x`, "curl%20-u%20admin%3A[CRED]%20x"],
  ];
  for (const [text, want] of cases) assert.equal(sent(text), want, text);
});

test("ordinary commands and text with the same words are left as they were", () => {
  for (const text of [
    "net user bob /domain", "net user /add", "net user backdoor /delete", "the net user logged in again today",
    "net use Z: /user:corp\\bob", "net use \\\\fs01\\share /user:bob", "net use * /delete",
    "curl -u $API_USER:$API_PASS https://x.example/", "curl -u admin https://x.example/", "docker run -u 1000:1000 img",
    "ssh -p 2222 host", "mysql -P 3306 -h db", "mysql --port 3306", "docker login --password-stdin", "tool --password $env:PW",
    "New-LocalUser -Password $securePassword", "see /forgot-password page for help", "<a href=/reset>Reset your password</a>",
    "<PasswordLastSet>2026-11-01</PasswordLastSet>", '{"name":"password_age","value":"90 days"}', '{"name":"user","value":"bob smith"}',
    "Cookie: none", "a cookie: was set", "https://x.example/a?design=abcdefghij", "psexec -accepteula \\\\host cmd",
  ]) {
    assert.equal(sent(text), text);
    const event = JSON.stringify({ cmd: text });
    assert.equal(sent(event), event);
  }
});

test("a secret holding one already hidden is hidden whole and maps back; one that is only that is not wrapped again", () => {
  assert.equal(sent("curl -u admin:https://u:pw12345@h/x"), "curl -u admin:[CRED]"); // sent() proves it maps back
  assert.match(sent('--password "-----BEGIN PRIVATE KEY----- QUJD -----END PRIVATE KEY-----"'), /^--password "\[SECRET\]"$/);
});
