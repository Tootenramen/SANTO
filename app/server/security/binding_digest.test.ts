// Review of approval binding (core 0b9ba97): the preview a viewer can read (GET /api/approvals returns preview_json) carries
// `digest` = sha256(canon({method, url, headers, body})) over the RAW request, secret values included, unkeyed. Everything else in
// that preimage is known to a viewer (they can read the workflow and the masked request record), so a low-entropy secret falls to
// an offline dictionary attack on the digest. Fix (core): key the binding digests, e.g. HMAC-SHA256 under a per-install key derived
// from the master key; the execution-time comparison and the receipt keep working because both sides use the same key.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeApp, listen } from "../../tests/helpers.ts";
import { canon } from "../store/db.ts";

const SPEC = "core: binding digests are unkeyed sha256 over the raw request; key them (HMAC under an install key)";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// Found by security 2026-10-27 (Summer2026 recovered), fixed by core: digests are HMAC-SHA256 under hkdf(master, "santo.binding/1").
void SPEC;
test("binding digest: a viewer cannot recover a short secret from an approval preview by dictionary", async () => {
  const app = makeApp();
  const target = await listen((_req, res) => res.end("{}"));
  try {
    app.secrets.set("FW_PASS", "Summer2026");
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "fw", name: "fw", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "Block it?" },
      { id: "block", type: "http", method: "POST", url: `${target.url}/block`, headers: { authorization: "Basic {{ secrets.FW_PASS }}" } },
    ] }).errors, []);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
    await app.engine.idle();
    const ap = app.db.prepare("SELECT id, preview_json FROM approvals WHERE status='pending'").get() as { id: string; preview_json: string };
    const item = (JSON.parse(ap.preview_json) as { items: { step: string; digest: string }[] }).items.find((i) => i.step === "block")!;
    assert.ok(item?.digest, "the preview covers the request");
    assert.doesNotMatch(ap.preview_json, /Summer2026/, "the value itself is never shown (holds today)");
    assert.equal(app.engine.decide(ap.id, "approved", "bob").ok, true);
    await app.engine.idle();
    // what a viewer reads: the masked request record of the step
    const rec = JSON.parse((app.db.prepare("SELECT input_json FROM run_steps WHERE step_id='block'").get() as { input_json: string }).input_json) as { method: string; url: string; headers: Record<string, string>; body?: unknown };
    const dictionary = ["password", "Winter2025", "Spring2026", "Summer2026", "Autumn2026", "letmein1"];
    const recovered = dictionary.find((guess) => {
      const headers = JSON.parse(JSON.stringify(rec.headers).split("***").join(guess));
      return sha(canon({ method: rec.method, url: rec.url, headers, body: rec.body ?? null })) === item.digest;
    });
    assert.equal(recovered, undefined, `the secret was recovered offline from the preview digest: ${recovered}`);
  } finally { await target.close(); }
});
