import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHmac } from "node:crypto";
import { makeApp, startIngress } from "./helpers.ts";
import { rng, value } from "../qa/fuzz/admin.ts";

// Ingress fuzz (quality): one real hook per auth scheme, seeded hostile deliveries. CONTRACT: no 5xx ever; on a signed
// hook every forged, stale, malformed or wrong-method delivery is a 4xx AND stores nothing (stance: rejected requests store
// nothing); a correctly signed delivery is accepted and stored; the audit chain verifies afterwards.
const hmac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");
const now = () => Math.floor(Date.now() / 1000);
const good: Record<string, (secret: string, body: string) => Record<string, string>> = {
  santo: (s, b) => { const t = now(); return { "x-santo-signature": `t=${t},v1=${hmac(s, `${t}.${b}`)}` }; },
  github: (s, b) => ({ "x-hub-signature-256": `sha256=${hmac(s, b)}` }),
  slack: (s, b) => { const t = now(); return { "x-slack-request-timestamp": String(t), "x-slack-signature": `v0=${hmac(s, `v0:${t}:${b}`)}` }; },
  bearer: (s) => ({ authorization: `Bearer ${s}` }),
};
/** Forgeries: each is a plausible attacker header set for `body` that must NOT authenticate. */
function forged(r: ReturnType<typeof rng>, scheme: string, secret: string, body: string): Record<string, string> {
  const wrong = secret.slice(0, -2) + (secret.endsWith("AA") ? "BB" : "AA");
  const t = now(), stale = t - 301 - r.int(10_000), other = body + " ";
  const k = r.int(6);
  if (k === 0) return {}; // no auth at all
  if (k === 1) return good[scheme]!(wrong, body); // right format, wrong secret
  if (k === 2) return scheme === "bearer" ? { authorization: `Bearer ${secret.slice(1)}` } : good[scheme]!(secret, other); // signature of a different body
  if (scheme === "santo") return [{ "x-santo-signature": `t=${stale},v1=${hmac(secret, `${stale}.${body}`)}` }, { "x-santo-signature": `v1=${hmac(secret, body)}` }, { "stripe-signature": `t=${t},v1=${"0".repeat(64)}` }][k - 3]!;
  if (scheme === "github") return [{ "x-hub-signature-256": hmac(secret, body) }, { "x-hub-signature-256": "sha256=" }, { "x-hub-signature": `sha1=${createHmac("sha1", secret).update(body).digest("hex")}` }][k - 3]!;
  if (scheme === "slack") return [{ "x-slack-request-timestamp": String(stale), "x-slack-signature": `v0=${hmac(secret, `v0:${stale}:${body}`)}` }, { "x-slack-request-timestamp": "1e9", "x-slack-signature": "v0=00" }, { "x-slack-signature": `v0=${hmac(secret, `v0:${t}:${body}`)}` }][k - 3]!;
  return [{ authorization: `bearer ${secret}` }, { authorization: `Bearer  ${secret}` }, { authorization: `Basic ${Buffer.from(`x:${secret}`).toString("base64")}` }][k - 3]!;
}
const TYPES = ["application/json", "text/plain", "application/x-www-form-urlencoded", "application/xml", "", "multipart/form-data; boundary=x", "application/json; charset=utf-16"];

function send(port: number, path: string, method: string, headers: Record<string, string>, body: string): Promise<number> {
  return new Promise((ok) => {
    const rq = http.request({ host: "127.0.0.1", port, path, method, agent: false, headers: { ...headers, "content-length": Buffer.byteLength(body) } }, (res) => { res.resume(); res.on("end", () => ok(res.statusCode ?? 0)); });
    rq.on("error", () => ok(0));
    rq.end(body);
  });
}

test("ingress fuzz: per auth scheme, forgeries are 4xx and store nothing, valid deliveries land, never a 5xx", { timeout: 120_000 }, async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  const stored = (hook: string) => (app.db.prepare("SELECT COUNT(*) n FROM events WHERE hook_id=?").get(hook) as { n: number }).n;
  const r = rng(23);
  const bad: string[] = [];
  try {
    for (const scheme of ["santo", "github", "slack", "bearer"]) {
      const h = app.createHook({ name: `fz-${scheme}`, auth: scheme as never, rate_per_min: 100_000 });
      // The valid delivery goes first (a throttled address is still refused for further FAILED attempts).
      const body0 = JSON.stringify({ ok: scheme });
      assert.equal(await send(ing.port, h.url, "POST", { "content-type": "application/json", ...good[scheme]!(h.secret!, body0) }, body0), 202, `${scheme}: a correctly signed delivery was refused`);
      assert.equal(stored(h.id), 1, `${scheme}: the accepted delivery was not stored`);
      for (let i = 0; i < 60; i++) {
        const body = r.int(3) ? JSON.stringify(value(r)) : String(value(r));
        const method = r.int(8) === 0 ? r.pick(["GET", "PUT", "DELETE", "PATCH"]) : "POST";
        const headers = { "content-type": r.pick(TYPES), ...forged(r, scheme, h.secret!, body) };
        const st = await send(ing.port, h.url, method, headers, body);
        if (st >= 500 || st === 0 || (st >= 200 && st < 300)) bad.push(`${scheme} forged ${method} -> ${st} ${JSON.stringify(headers).slice(0, 120)}`);
      }
      assert.equal(stored(h.id), 1, `${scheme}: a rejected delivery stored an event`);
    }
    const open = app.createHook({ name: "fz-none", auth: "none", rate_per_min: 100_000 });
    for (let i = 0; i < 80; i++) {
      const body = r.int(4) ? JSON.stringify(value(r)) : r.pick(["", "{", "\u0000\u0001", "a=1&a=2&__proto__[x]=1", "<x><y/></x>", "%%%"]);
      const st = await send(ing.port, open.url + r.pick(["", "?a=1", "?__proto__=x", "?%zz"]), "POST", { "content-type": r.pick(TYPES) }, body);
      if (st >= 500 || st === 0) bad.push(`none -> ${st} body ${body.slice(0, 60)}`);
    }
    for (const path of ["/hook/hk_0000000000000000", "/hook/", "/hook/../api/health", "//", "/hook/%00"]) {
      const st = await send(ing.port, path, "POST", { "content-type": "application/json" }, "{}");
      if (st >= 500 || st === 0 || st < 400) bad.push(`path ${path} -> ${st}`);
    }
    assert.deepEqual(bad, []);
    assert.ok(app.audit.verify().ok, "audit chain broken after the fuzz");
    assert.equal(Object.hasOwn(Object.prototype, "x"), false);
  } finally { await ing.close(); }
});

// QA-10 (fixed by core): the per-(hook, address) failure throttle used to refuse EVERY request from that address once it
// is exhausted, including correctly signed ones. Behind a reverse proxy or tunnel all senders share one address, so anyone
// who knows a hook URL could lock the real sender out with 30 forgeries a minute. Correctly signed deliveries must pass.
test("ingress: a correctly signed delivery is still accepted after 30+ forgeries from the same address (QA-10)", { timeout: 30_000 }, async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const h = app.createHook({ name: "lockout", auth: "github", rate_per_min: 100_000 });
    for (let i = 0; i < 35; i++) await send(ing.port, h.url, "POST", { "content-type": "application/json", "x-hub-signature-256": `sha256=${"0".repeat(64)}` }, "{}");
    const body = '{"real":true}';
    assert.equal(await send(ing.port, h.url, "POST", { "content-type": "application/json", ...good.github!(h.secret!, body) }, body), 202, "the real sender is locked out");
  } finally { await ing.close(); }
});
