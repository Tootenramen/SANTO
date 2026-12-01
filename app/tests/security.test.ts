import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { sign, verify, REPLAY_WINDOW_SECONDS } from "../server/security/signature.ts";
import { seal, open } from "../server/security/secrets.ts";
import { isPrivateAddress, safeFetch, SsrfError } from "../server/security/ssrf.ts";
import { pseudonymize } from "../server/ai/redact.ts";
import { openDb, Audit } from "../server/store/db.ts";
import { tmp, listen } from "./helpers.ts";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const body = Buffer.from('{"a":1}');
const now = 1_800_000_000_000;

test("santo signature: valid, tampered body, wrong secret, stale, missing", () => {
  const h = { "x-santo-signature": sign("s3cret", body, now / 1000) };
  assert.equal(verify("santo", "s3cret", body, h, now).ok, true);
  assert.equal(verify("santo", "s3cret", Buffer.from('{"a":2}'), h, now).reason, "bad-signature");
  assert.equal(verify("santo", "other", body, h, now).reason, "bad-signature");
  assert.equal(verify("santo", "s3cret", body, h, now + (REPLAY_WINDOW_SECONDS + 5) * 1000).reason, "stale-timestamp");
  assert.equal(verify("santo", "s3cret", body, {}, now).reason, "missing-signature");
});

test("github, slack, bearer schemes", () => {
  const gh = createHmac("sha256", "k").update(body).digest("hex");
  assert.equal(verify("github", "k", body, { "x-hub-signature-256": `sha256=${gh}` }, now).ok, true);
  assert.equal(verify("github", "k", body, { "x-hub-signature-256": `sha256=${"0".repeat(64)}` }, now).ok, false);
  const ts = String(now / 1000);
  const sl = createHmac("sha256", "k").update(Buffer.concat([Buffer.from(`v0:${ts}:`), body])).digest("hex");
  assert.equal(verify("slack", "k", body, { "x-slack-request-timestamp": ts, "x-slack-signature": `v0=${sl}` }, now).ok, true);
  assert.equal(verify("bearer", "tok", body, { authorization: "Bearer tok" }, now).ok, true);
  assert.equal(verify("bearer", "tok", body, { authorization: "Bearer nope" }, now).ok, false);
  assert.equal(verify("none", "", body, {}, now).ok, true);
});

test("sealed secrets round-trip and detect tampering", () => {
  const k = randomBytes(32);
  const s = seal(k, "hunter2");
  assert.equal(open(k, s), "hunter2");
  assert.notEqual(s, seal(k, "hunter2"), "fresh IV each time");
  // Flip one bit of a decoded part. Editing the text instead can decode to the same bytes (base64url's spare bits),
  // which made this fail now and then.
  for (const part of [1, 2, 3]) {
    const parts = s.split(".");
    const bytes = Buffer.from(parts[part]!, "base64url");
    bytes[bytes.length - 1]! ^= 1;
    parts[part] = bytes.toString("base64url");
    assert.throws(() => open(k, parts.join(".")), `changed part ${part}`);
  }
  assert.throws(() => open(randomBytes(32), s));
});

test("private address classification", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"])
    assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("safeFetch refuses private targets, bad schemes, credentials", async () => {
  await assert.rejects(safeFetch("http://169.254.169.254/latest/meta-data"), SsrfError);
  await assert.rejects(safeFetch("http://127.0.0.1:1/"), SsrfError);
  await assert.rejects(safeFetch("http://localhost:1/"), SsrfError);
  await assert.rejects(safeFetch("file:///etc/passwd"), SsrfError);
  await assert.rejects(safeFetch("http://user:pw@example.com/"), SsrfError);
});

test("safeFetch follows redirects only within limits and caps size", async () => {
  const s = await listen((req, res) => {
    if (req.url === "/loop") { res.writeHead(302, { location: "/loop" }); return void res.end(); }
    if (req.url === "/big") return void res.end("x".repeat(5000));
    res.end("ok");
  });
  try {
    await assert.rejects(safeFetch(`${s.url}/loop`, { allowPrivate: true, maxRedirects: 2 }), /too many redirects/);
    const r = await safeFetch(`${s.url}/big`, { allowPrivate: true, maxBytes: 1000 });
    assert.equal(r.truncated, true);
    assert.ok(r.body.length <= 1000);
  } finally { await s.close(); }
});

test("pseudonymize masks emails, IPs, tokens, cards and is stable", () => {
  const t = "mail bob@example.com from 203.0.113.9 token AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA card 4111 1111 1111 1111";
  const a = pseudonymize(t, "salt");
  assert.ok(!/bob@example|203\.0\.113|AAAAAAAA|4111/.test(a.text), a.text);
  assert.equal(a.count >= 4, true);
  assert.equal(pseudonymize(t, "salt").text, a.text);
  assert.notEqual(pseudonymize(t, "other").text, a.text);
});

test("audit chain verifies, and edits / deletions are detected", () => {
  const db = openDb(join(tmp(), "a.db"));
  const au = new Audit(db);
  for (let i = 0; i < 5; i++) au.append("t", "act", { i });
  assert.deepEqual({ ok: au.verify().ok, count: au.verify().count }, { ok: true, count: 5 });
  db.prepare("UPDATE audit SET data_json='{\"i\":99}' WHERE seq=3").run();
  assert.equal(au.verify().ok, false);
  assert.equal(au.verify().brokenAt, 3);
  db.prepare("UPDATE audit SET data_json='{\"i\":2}' WHERE seq=3").run();
  assert.equal(au.verify().ok, true);
  db.prepare("DELETE FROM audit WHERE seq=2").run();
  assert.equal(au.verify().ok, false);
});
