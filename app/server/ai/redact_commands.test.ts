// More secrets that nothing but the program, header or place names: what EDR command lines, config files and links
// carry. The secret is hidden and the rest stays. These are the shapes listed here, not every shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { depseudonymize, pseudonymize } from "./redact.ts";

// Made-up, assembled so that no scanner takes this file for a leak. § marks where it goes.
const S = "Zq81mm" + "Demo4410xx";
const HIDDEN = [
  "plink -pw § bob@host", 'pscp -pw "§" a.txt bob@host:', "psftp.exe -l bob -pw § host",
  "winrs -r:host -u:bob -p:§ cmd", "xfreerdp /u:bob /p:§ /v:host", "cmdkey /add:host /user:bob /pass:§",
  "schtasks /create /ru bob /rp § /tn x /tr calc.exe", "schtasks /run /s host /u bob /p § /tn x",
  "docker login -u bob -p §", "podman login registry.example -u bob -p §", "helm registry login r.example -u bob -p §",
  "sqlcmd -S db -U sa -P §", 'osql -S db -U sa -P "§"', "openssl rsa -in k.pem -passin pass:§", "openssl pkcs12 -export -passout pass:§",
  "7z a -p§ out.7z in", "zip -P § out.zip in", "unzip -P § a.zip",
  "smbclient //h/share -U admin%§", "lftp -u bob,§ ftp.example", "htpasswd -b .htpasswd bob §", "htpasswd -cb /etc/.htpasswd bob §",
  "echo § | sudo -S id", "wget --ftp-password § ftp://h/f", "wget --proxy-password=§ http://h/",
  "X-Auth-Key: §", "Ocp-Apim-Subscription-Key: §", "x-functions-key: §", '{"x-goog-api-key": "§"}',
  "Authorization: GenieKey §", "Authorization: Zoho-oauthtoken §",
  "https://outlook.office.com/webhook/ab12@cd34/IncomingWebhook/§/ef56", "https://acme.webhook.office.com/webhookb2/ab12@cd34/IncomingWebhook/§/ef56",
  '<add key="DbPassword" value="§" />', '<add key="ApiKey" value="two words §" />',
  "pass=§", "user=bob&pass=§&x=1", "GET /login?u=bob&pw=§ HTTP/1.1", '{"pass":"§"}', '{"pw": "§"}',
  "https://app:§#2024@db.example/x", "https://app:§?y@db.example/x",
];

test("the secret goes, in plain text and inside a JSON event, and the text still maps back", () => {
  for (const line of HIDDEN) {
    assert.equal(line.split("§").length, 2, `one place for the secret: ${line}`);
    const text = line.replace("§", S);
    for (const t of [text, JSON.stringify({ cmd: text })]) {
      const map = new Map<string, string>();
      const out = pseudonymize(t, "salt", map).text;
      assert.ok(!out.includes(S), `${t} -> ${out}`);
      assert.equal(depseudonymize(out, map), t);
    }
  }
});

// A program's gap stops at the program's next mention, which must then find the secret itself: here the name comes
// again in an address, a file name, a path or a second command before the switch.
const NAMED_TWICE = [
  "curl https://curl.example/x -u bob:§", "psexec \\\\host -c psexec.exe -p § cmd", "mysql -h mysql.internal -p§",
  "net use \\\\net\\share & net use z: § /user:bob", "plink -load plink -pw § host", "7z a 7z.zip -p§ in", "7za a -t7z out.7z -p§",
  "zip -r backup.zip dir -P § ", "unzip -d /tmp/unzip a.zip -P §", "docker login docker.example -u bob -p §",
  "cmdkey /add:cmdkey.example /user:bob /pass:§", "schtasks /create /tn schtasks /rp § /tr calc.exe", "sqlcmd -S sqlcmd.db -U sa -P §",
  // The second "net use" has no space after it, so the first one's gap must not stop there.
  "net use net use-§ /user:bob",
  "xfreerdp /v:freerdp.example /p:§","winrs -r:winrs.example -p:§ cmd", "lftp -e lftp -u bob,§ ftp.example", "smbclient //smbclient/share -U bob%§",
];

test("a program named twice before its switch: the secret still goes", () => {
  for (const line of NAMED_TWICE) {
    const text = line.replace("§", S);
    for (const t of [text, JSON.stringify({ cmd: text })]) {
      const map = new Map<string, string>();
      const out = pseudonymize(t, "salt", map).text;
      assert.ok(!out.includes(S), `${t} -> ${out}`);
      assert.equal(depseudonymize(out, map), t);
    }
  }
});

test("more different values than are remembered: each keeps its own placeholder, and a repeat gets the same one", () => {
  const lines = Array.from({ length: 25_000 }, (_, i) => `user${i}@corp.example`);
  const text = [...lines, lines[0], lines[24_999]].join(" ");
  const map = new Map<string, string>();
  const out = pseudonymize(text, "salt", map).text.split(" ");
  assert.equal(out[25_000], out[0]);
  assert.equal(out[25_001], out[24_999]);
  assert.equal(map.size, 25_000);
  assert.equal(depseudonymize(out.join(" "), map), text);
});

const SGKEY ="SG." + "abcdefgh12345678abcd" + "." + "abcdefghij0123456789abcdefghij0123456789abc";

test("a SendGrid key is known by its shape", () => {
  const out = pseudonymize(`key ${SGKEY} used`, "salt").text;
  assert.match(out, /^key \[SECRET:[0-9a-f]{8}\] used$/);
});

// Ordinary lines with the same flags and words. What was run is the evidence: none of it may be hidden.
const KEPT = [
  "msbuild app.sln /p:Configuration=Release", "mkdir -p /tmp/stage", "docker run -p 8080:80 nginx", "docker login registry.example --password-stdin",
  "ssh -p 2222 host", "unzip -p a.zip readme.txt", "zip -r out.zip folder", "7z x -y archive.7z", "plink -load saved host",
  "schtasks /create /tn Updater /tr calc.exe /ru SYSTEM", "sqlcmd -S db -E -Q select1", "openssl x509 -in cert.pem -noout -text",
  "openssl rsa -passin env:KEYPASS -in k.pem", "smbclient -U bob //h/share", "lftp -u bob ftp.example", "echo done | sudo tee /etc/motd",
  "spf=pass dkim=pass dmarc=pass", "tests pass=1240 fail=0 skipped=3", "action=pass src=lan", '{"pass": true}', '{"pass": "accepted"}', "bypass=Zq81mmDemo",
  "cmdkey /list", "xfreerdp /u:bob /v:host /port:3389", "winrs -r:host ipconfig", "htpasswd -D .htpasswd bob",
  "https://host.example:8443?next=a@b", "https://outlook.office.com/mail/inbox", '<add key="PasswordPolicyUrl" value="/help/passwords" />',
];

test("ordinary lines with the same flags and words are left as they were", () => {
  for (const text of KEPT) {
    // An address in a line is still pseudonymized; nothing else may change.
    assert.equal(pseudonymize(text, "salt").text.replace(/\[EMAIL:[0-9a-f]{8}\]/g, "a@b"), text);
  }
});
