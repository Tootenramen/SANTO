// Review of the missing-header pre-check (core 0dd077e, security's suggestion): a request without the scheme's header is refused
// before the body is read. The pre-check must accept EVERY header the scheme's verifier accepts, or it locks out real senders:
// the `santo` scheme also verifies Stripe-style deliveries (`stripe-signature`, same signed-payload format, signature.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress } from "../../tests/helpers.ts";
import { sign } from "./signature.ts";

test("ingress pre-check: a valid Stripe-style delivery (stripe-signature only) is accepted on a santo hook", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "billing", auth: "santo" });
    const body = JSON.stringify({ type: "charge.dispute.created" });
    const r = await fetch(`${ing.url}${hook.url}`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": sign(hook.secret!, body, Math.floor(Date.now() / 1000)) }, body });
    assert.equal(r.status, 202, "a correctly signed Stripe-style delivery was refused before verification");
  } finally { await ing.close(); }
});

test("ingress pre-check: control - no signature header at all is refused (401) and stores nothing; x-santo-signature works", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const hook = app.createHook({ name: "edr", auth: "santo" });
    const body = JSON.stringify({ a: 1 });
    assert.equal((await fetch(`${ing.url}${hook.url}`, { method: "POST", headers: { "content-type": "application/json" }, body })).status, 401);
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n, 0);
    const ok = await fetch(`${ing.url}${hook.url}`, { method: "POST", headers: { "content-type": "application/json", "x-santo-signature": sign(hook.secret!, body, Math.floor(Date.now() / 1000)) }, body });
    assert.equal(ok.status, 202);
  } finally { await ing.close(); }
});

test("signature: SCHEME_HEADERS lists every header verify() authenticates from, and nothing verifies without one", async () => {
  const { SCHEME_HEADERS, verify } = await import("./signature.ts");
  const { createHmac } = await import("node:crypto");
  const secret = "s3cret-value", body = Buffer.from('{"a":1}'), now = Date.now(), ts = Math.floor(now / 1000);
  const hex = (d: string | Buffer) => createHmac("sha256", secret).update(d).digest("hex");
  const valid: Record<string, string> = {
    authorization: `Bearer ${secret}`, "x-hub-signature-256": `sha256=${hex(body)}`, "x-hub-signature": `sha256=${hex(body)}`,
    "x-slack-signature": `v0=${hex(Buffer.concat([Buffer.from(`v0:${ts}:`), body]))}`,
    "x-santo-signature": sign(secret, body, ts), "stripe-signature": sign(secret, body, ts),
  };
  const extra = { "x-slack-request-timestamp": String(ts) }; // a companion header, not an authenticator
  for (const [mode, names] of Object.entries(SCHEME_HEADERS) as [Parameters<typeof verify>[0], readonly string[]][]) {
    if (mode === "none") { assert.equal(verify(mode, secret, body, {}, now).ok, true); continue; }
    for (const n of names) assert.equal(verify(mode, secret, body, { ...extra, [n]: valid[n]! }, now).ok, true, `${mode} via ${n}`);
    // every OTHER authenticator header, all valid, still does not authenticate this scheme
    const others = Object.fromEntries(Object.entries(valid).filter(([k]) => !names.includes(k)));
    assert.equal(verify(mode, secret, body, { ...extra, ...others }, now).ok, false, `${mode} without its headers`);
  }
});
