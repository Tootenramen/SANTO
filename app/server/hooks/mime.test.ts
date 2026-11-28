// PAR-8 parsing half: raw mail POSTed by an inbound-mail service becomes a structured event; malformed or hostile input
// never throws and stays bounded; the raw message is stored unchanged (events are immutable).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseEmail, decodeWords, MIME_LIMITS } from "./mime.ts";
import { makeApp, startIngress } from "../../tests/helpers.ts";

const pdf = Buffer.from("%PDF-1.4 fake invoice");
const html = Buffer.from('<p>Verify your account: <a href="https://login.examp1e.com/reset?u=dana">click</a></p>').toString("base64");
const RAW = [
  "Return-Path: <billing@examp1e.com>",
  "Authentication-Results: mx.example.org; spf=fail smtp.mailfrom=examp1e.com; dkim=none; dmarc=fail header.from=examp1e.com",
  'From: "IT Support" <billing@examp1e.com>',
  "To: dana@example.org, \"Lee, Sam\" <sam@example.org>",
  "Subject: =?UTF-8?B?w4Fjb3VudCDinIUgc3VzcGVuZGVk?=",
  "Date: Tue, 27 Oct 2026 10:00:00 +0000",
  "Message-ID: <abc123@examp1e.com>",
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="OUTER"',
  "",
  "--OUTER",
  'Content-Type: multipart/alternative; boundary="INNER"',
  "",
  "--INNER",
  "Content-Type: text/plain; charset=utf-8",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "Your account is suspended =E2=80=94 verify at https://login.examp1e.com/reset?u=3Ddana now.=",
  "",
  "--INNER",
  "Content-Type: text/html; charset=utf-8",
  "Content-Transfer-Encoding: base64",
  "",
  html,
  "--INNER--",
  "",
  "--OUTER",
  'Content-Type: application/pdf; name="invoice.pdf"',
  'Content-Disposition: attachment; filename="invoice.pdf"',
  "Content-Transfer-Encoding: base64",
  "",
  pdf.toString("base64"),
  "--OUTER--",
  "",
].join("\r\n");

test("mime: headers, encoded-word subject, QP text, base64 html, attachment metadata, urls, SPF/DKIM/DMARC verdicts", () => {
  const e = parseEmail(Buffer.from(RAW, "latin1"));
  assert.equal(e.subject, "Ácount ✅ suspended");
  assert.equal(e.from, '"IT Support" <billing@examp1e.com>');
  assert.deepEqual(e.to, ["dana@example.org", '"Lee, Sam" <sam@example.org>']);
  assert.match(e.text, /suspended — verify at https:\/\/login\.examp1e\.com\/reset\?u=dana now\./);
  assert.match(e.html, /<a href="https:\/\/login\.examp1e\.com\/reset\?u=dana">/);
  assert.deepEqual(e.attachments, [{ filename: "invoice.pdf", content_type: "application/pdf", size: pdf.length, sha256: createHash("sha256").update(pdf).digest("hex") }]);
  assert.ok(e.urls.includes("https://login.examp1e.com/reset?u=dana"));
  assert.deepEqual(e.auth, { spf: "fail", dkim: "none", dmarc: "fail" });
  assert.equal(e.message_id, "<abc123@examp1e.com>");
  assert.equal(decodeWords("=?ISO-8859-1?Q?caf=E9_cr=E8me?="), "café crème");
});

test("mime: hostile input never throws and stays bounded (no boundary, deep nesting, garbage, huge part count)", () => {
  for (const raw of ["", "garbage without headers", "Content-Type: multipart/mixed\r\n\r\nno boundary", "Subject: =?bogus-charset?B?////?=\r\n\r\nx"]) assert.doesNotThrow(() => parseEmail(Buffer.from(raw)));
  let nested = "body";
  for (let i = 0; i < 50; i++) nested = `Content-Type: multipart/mixed; boundary="b${i}"\r\n\r\n--b${i}\r\n${nested}\r\n--b${i}--\r\n`;
  assert.doesNotThrow(() => parseEmail(Buffer.from(nested)));
  const many = ["Content-Type: multipart/mixed; boundary=X", "", ...Array.from({ length: 1000 }, (_, i) => `--X\r\nContent-Type: application/octet-stream\r\n\r\n${i}`), "--X--"].join("\r\n");
  const e = parseEmail(Buffer.from(many));
  assert.ok(e.attachments.length < MIME_LIMITS.parts, `bounded parts (${e.attachments.length})`);
});

test("email over the universal listener: message/rfc822 becomes event.body.email; a workflow branches on DMARC; raw kept as sent", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "inbound-mail", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "phish", name: "phish", trigger: { hook: hook.id, when: 'event.body.email.auth.dmarc == "fail"' }, steps: [
      { id: "c", type: "case", title: "Suspicious mail: {{ event.body.email.subject }}", severity: "high" },
    ] }).ok, true);
    const r = await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "message/rfc822" }, body: Buffer.from(RAW, "latin1") });
    assert.equal(r.status, 202);
    await app.engine.idle();
    const c = app.db.prepare("SELECT title FROM cases").get() as { title: string } | undefined;
    assert.equal(c?.title, "Suspicious mail: Ácount ✅ suspended");
    const ev = app.db.prepare("SELECT body FROM events").get() as { body: Uint8Array };
    assert.equal(Buffer.from(ev.body).toString("latin1"), RAW, "the raw message is stored byte for byte");
  } finally { await ing.close(); }
});

// CORE-19: a hook with authserv_id set trusts only that receiver's Authentication-Results, live and on replay.
test("hook authserv_id: sender-forged verdicts are null, the named receiver's count, and it is validated + audited", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "mail-authserv", auth: "none" });
    assert.throws(() => app.setHookAuthservId(hook.id, "bad id; x", "t"), /authserv_id/);
    app.setHookAuthservId(hook.id, "mx.example.org", "t");
    const forged = RAW.replace("Authentication-Results: mx.example.org;", "Authentication-Results: evil.example;");
    for (const raw of [forged, RAW]) await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "message/rfc822" }, body: Buffer.from(raw, "latin1") });
    const evs = app.db.prepare("SELECT id FROM events ORDER BY received_at, rowid").all() as { id: string }[];
    const dm = (id: string) => (app.ingress.scopeOf(id)!.body as { email: { auth: { dmarc: string | null } } }).email.auth.dmarc;
    assert.deepEqual(evs.map((e) => dm(e.id)), [null, "fail"]);
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='hook.authserv_set'").get());
  } finally { await ing.close(); }
});
