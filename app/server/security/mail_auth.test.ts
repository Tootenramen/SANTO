// Review of the email trigger (core 7d0ffdf, server/hooks/mime.ts). Phishing workflows branch on event.body.email.auth.dmarc, so
// the SPF/DKIM/DMARC verdicts must come only from the receiving server's own Authentication-Results, read per RFC 8601: each
// `;`-separated resinfo starts with `method=result`; property values (smtp.mailfrom=..., header.from=...) are data the sender
// controls. Today the verdict is the first `\bdmarc=` match ANYWHERE in the header text.
import test from "node:test";
import assert from "node:assert/strict";
import { parseEmail } from "../hooks/mime.ts";

const mail = (ar: string[], extra = "") => Buffer.from([
  ...ar.map((h) => `Authentication-Results: ${h}`),
  "From: \"IT Helpdesk\" <helpdesk@corp-example.com>", "To: alice@corp.example", "Subject: Password expires today", extra,
  "Content-Type: text/plain", "", "Reset it at https://corp-example.com/reset",
].filter((l) => l !== "").join("\r\n").replace("Content-Type: text/plain\r\n", "Content-Type: text/plain\r\n\r\n"));

test("mail auth: control - an honest receiver header gives its verdicts", () => {
  const e = parseEmail(mail(["amazonses.com; spf=fail (spf: domain of evil.example does not designate 198.51.100.7) smtp.mailfrom=bounce@evil.example; dkim=none; dmarc=fail header.from=corp-example.com"]));
  assert.deepEqual(e.auth, { spf: "fail", dkim: "none", dmarc: "fail" });
});

test("mail auth: an envelope sender the receiver echoes cannot forge dmarc=pass", () => {
  // `dmarc=pass` is a valid local part; the receiver writes it into smtp.mailfrom= BEFORE its real dmarc result.
  const e = parseEmail(mail(["amazonses.com; spf=fail (spf: domain of evil.example does not designate 198.51.100.7) smtp.mailfrom=dmarc=pass@evil.example; dkim=none; dmarc=fail header.from=corp-example.com"]));
  assert.equal(e.auth.dmarc, "fail", "the sender-controlled smtp.mailfrom value was read as the DMARC verdict");
  assert.equal(e.auth.spf, "fail");
});

test("mail auth: a sender-supplied Authentication-Results below the receiver's does not override it", () => {
  // Receivers PREPEND their header; anything further down came with the message. A receiver header without a dmarc result
  // (not evaluated) must give dmarc: null, not the attacker's "pass".
  const e = parseEmail(mail(["amazonses.com; spf=fail smtp.mailfrom=bounce@evil.example; dkim=none", "corp-example.com; dmarc=pass header.from=corp-example.com"]));
  assert.equal(e.auth.dmarc, null);
});

test("mail auth: duplicate From is flagged and a 'constructor' header is plain text", () => {
  const e = parseEmail(Buffer.from("From: a@x.example\r\nFrom: b@y.example\r\nconstructor: hi\r\n\r\nbody"));
  assert.equal(e.duplicate_from, true);
  assert.equal(e.from, "a@x.example");
  assert.equal(e.headers.constructor, "hi");
  assert.equal(parseEmail(Buffer.from("Subject: s\r\n\r\nb")).duplicate_from, false);
});

// CORE-18: the ';' split in parseEmail ignores quoted strings and comments, both of which can carry a sender-chosen ';'.
// A receiver echoing smtp.mailfrom="x; dmarc=pass"@evil.example hands the attacker a resinfo that starts with dmarc=pass,
// and the first-wins rule then prefers it to the receiver's real (later) dmarc=fail. Landed in fe7dbf2.
test("mail auth: a quoted ';' in the echoed envelope sender cannot start a forged dmarc resinfo", () => {
  const e = parseEmail(mail(['amazonses.com; spf=fail smtp.mailfrom="x; dmarc=pass"@evil.example; dkim=none; dmarc=fail header.from=corp-example.com']));
  assert.equal(e.auth.dmarc, "fail");
});

test("mail auth: a ';' inside a (nested) comment cannot start a forged dmarc resinfo", () => {
  assert.equal(parseEmail(mail(["amazonses.com; spf=fail (bad; dmarc=pass) smtp.mailfrom=a@evil.example; dmarc=fail"])).auth.dmarc, "fail");
  assert.equal(parseEmail(mail(["amazonses.com; spf=fail (a (b) ; dmarc=pass) smtp.mailfrom=a@evil.example; dmarc=fail"])).auth.dmarc, "fail");
});

// CORE-19 (security 2026-11-02): when the receiver adds no Authentication-Results (a relay that does not evaluate DMARC, or a mailbox
// forwarder), the FIRST header is the sender's own and fills every verdict. A hook option naming the receiver's authserv-id fixes it:
// only a header whose authserv-id equals it counts. Landed in acec296 (per-hook authserv_id).
test("mail auth: a hook that names its authserv-id ignores an Authentication-Results from anyone else", () => {
  const forged = mail(["evil.example; spf=pass smtp.mailfrom=a@corp-example.com; dkim=pass; dmarc=pass header.from=corp-example.com"]);
  const e = (parseEmail as (b: Buffer, o?: { authservId?: string }) => ReturnType<typeof parseEmail>)(forged, { authservId: "mx.corp.example" });
  assert.deepEqual(e.auth, { spf: null, dkim: null, dmarc: null });
});

test("mail auth: control - a header from the named authserv-id still gives its verdicts", () => {
  const ok = mail(["mx.corp.example 1; spf=fail smtp.mailfrom=a@evil.example; dkim=none; dmarc=fail header.from=corp-example.com"]);
  const e = (parseEmail as (b: Buffer, o?: { authservId?: string }) => ReturnType<typeof parseEmail>)(ok, { authservId: "mx.corp.example" });
  assert.deepEqual(e.auth, { spf: "fail", dkim: "none", dmarc: "fail" });
});
