// IDEAS-security #2b, canary HOOKS: spec for core as a todo regression. A decoy hook URL (planted in a config export, a wiki
// page, a backup) that nothing legitimate calls. Any request to it, signed or not, is the signal: it answers EXACTLY like an
// unknown hook (404 not_found, so a scanner learns nothing), stores no event (rejected requests store nothing), and appends
// `hook.canary_hit` (source address, method, user-agent, bytes; never the body) so core can open a high-severity case.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress } from "../../tests/helpers.ts";

const SPEC = "core: createHook({ canary: true }) + ingress answers as unknown, stores nothing, audits hook.canary_hit";

// Built by core (createHook({ canary: true }); a hit also opens a critical case). This was a todo until then.
void SPEC;
test("canary hook: any hit answers like an unknown hook, stores nothing, and is audited with its source", async () => {
  const app = makeApp();
  const ing = await startIngress(app);
  try {
    const decoy = app.createHook({ name: "legacy-siem", auth: "santo", canary: true } as never);
    const hit = async (path: string) => { const r = await fetch(ing.url + path, { method: "POST", headers: { "content-type": "application/json", "user-agent": "curl/8.0" }, body: '{"probe":1}' }); return { s: r.status, b: await r.text() }; };
    const unknown = await hit("/hook/hk_0000000000000000");
    assert.deepEqual(await hit(decoy.url), unknown, "indistinguishable from an unknown hook");
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n, 0);
    const rows = app.db.prepare("SELECT data_json FROM audit WHERE action='hook.canary_hit'").all() as { data_json: string }[];
    assert.equal(rows.length, 1);
    const d = JSON.parse(rows[0]!.data_json);
    assert.equal(d.hook, decoy.id); assert.equal(d.method, "POST"); assert.equal(d.user_agent, "curl/8.0"); assert.ok(d.source);
    assert.doesNotMatch(rows[0]!.data_json, /probe/, "the body is never recorded");
  } finally { await ing.close(); }
});
