// A `github` hook also takes the signature under the older header name, `X-Hub-Signature`, when it is the same HMAC-SHA256
// over the raw body ("sha256=<hex>"). Snyk and Bitbucket Cloud document that form (read as web search extracts,
// 2026-12-01; no delivery from either has been seen). SHA-1, which GitHub still sends under that name, is never accepted.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { makeApp, startIngress } from "../../tests/helpers.ts";
import { verify } from "./signature.ts";

const secret = "s3cret-value";
const body = Buffer.from('{"newIssues":[]}');
const mac = (alg: "sha1" | "sha256", key = secret, data: Buffer = body) => createHmac(alg, key).update(data).digest("hex");
const check = (headers: Record<string, string>) => { const v = verify("github", secret, body, headers, Date.now()); return `${v.ok ? "ok" : "no"} ${v.reason}`; };

test("github hooks: X-Hub-Signature is accepted only as HMAC-SHA256 of the raw body with this hook's secret", () => {
  assert.equal(check({ "x-hub-signature": `sha256=${mac("sha256")}` }), "ok github-hmac");
  assert.equal(check({ "x-hub-signature": `sha256=${mac("sha256", "another")}` }), "no bad-signature");
  assert.equal(check({ "x-hub-signature": `sha256=${mac("sha256", secret, Buffer.from('{"newIssues":[1]}'))}` }), "no bad-signature");
  assert.equal(check({ "x-hub-signature": `sha1=${mac("sha1")}` }), "no missing-signature", "a correct SHA-1 is still refused");
  assert.equal(check({ "x-hub-signature": `sha256=${mac("sha1")}` }), "no bad-signature", "SHA-1 under a sha256 label");
  assert.equal(check({ "x-hub-signature": mac("sha256") }), "no missing-signature");
});

test("github hooks: when X-Hub-Signature-256 is sent it alone decides; the older header cannot rescue it", () => {
  const sha1 = `sha1=${mac("sha1")}`, good = `sha256=${mac("sha256")}`, bad = `sha256=${"0".repeat(64)}`;
  assert.equal(check({ "x-hub-signature-256": good, "x-hub-signature": sha1 }), "ok github-hmac", "what GitHub sends");
  assert.equal(check({ "x-hub-signature-256": bad, "x-hub-signature": good }), "no bad-signature");
  assert.equal(check({ "x-hub-signature-256": "sha256=", "x-hub-signature": good }), "no bad-signature");
});

test("github hooks: a delivery signed under X-Hub-Signature gets through the listener, a SHA-1 one stores nothing, and no signature header is kept", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "snyk", auth: "github" });
    const send = (sig: string) => fetch(`${ing.url}${hook.url}`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature": sig }, body });
    const stored = () => app.db.prepare("SELECT headers_json FROM events").all() as { headers_json: string }[];
    assert.equal((await send(`sha1=${mac("sha1", hook.secret!)}`)).status, 401);
    assert.equal(stored().length, 0);
    assert.equal((await send(`sha256=${mac("sha256", hook.secret!)}`)).status, 202);
    assert.equal(stored().length, 1);
    assert.ok(!stored()[0]!.headers_json.includes("x-hub-signature"), stored()[0]!.headers_json);
  } finally { await ing.close(); }
});
