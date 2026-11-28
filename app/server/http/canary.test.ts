// Canary secrets wired (security's vault, 6ddc89e): an admin marks a decoy; when a workflow uses it, the decoy value is still
// served (no tip-off), the use is audited, and a CRITICAL case opens naming the consumer and run but never the secret.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen, startAdmin } from "../../tests/helpers.ts";

test("canary: marking is admin API; use opens a critical case that does not reveal which secret is the decoy", async () => {
  const seen: string[] = [];
  const target = await listen((req, res) => { seen.push(String(req.headers.authorization)); res.end("{}"); });
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  const H = { authorization: "Bearer boot", "content-type": "application/json" };
  try {
    app.secrets.set("LEGACY_API_KEY", "decoy-value-7f3a9c");
    assert.equal((await fetch(`${admin.url}/api/secrets/LEGACY_API_KEY/canary`, { method: "POST", headers: H, body: "{}" })).status, 200);
    const list = (await (await fetch(`${admin.url}/api/secrets/canaries`, { headers: H })).json()) as { name: string }[];
    assert.deepEqual(list.map((c) => c.name), ["LEGACY_API_KEY"]);
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "exfil", name: "exfil", trigger: { hook: hook.id }, steps: [
      { id: "call", type: "http", method: "GET", url: `${target.url}/x`, headers: { authorization: "Bearer {{ secrets.LEGACY_API_KEY }}" } },
    ] }).ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    assert.deepEqual(seen, ["Bearer decoy-value-7f3a9c"], "the decoy is served: no tip-off");
    const c = app.db.prepare("SELECT * FROM cases WHERE severity='critical'").all() as Record<string, unknown>[];
    assert.equal(c.length, 1);
    assert.match(String(c[0]!.title), /Decoy secret used by workflow exfil/);
    assert.doesNotMatch(JSON.stringify(c), /LEGACY_API_KEY|decoy-value/, "the case never names the decoy or its value");
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='secret.canary_tripped'").get());
    void run;
  } finally { await admin.close(); await target.close(); }
});
