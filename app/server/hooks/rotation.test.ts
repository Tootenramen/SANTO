// SEC-15 proof: hook-secret rotation with a grace window. The old secret authenticates inside the grace (event records
// auth_reason previous_secret), fails after it, and fails at once with grace_s 0. Closes THREAT_MODEL A1 GAP.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress, startAdmin, signedHeaders } from "../../tests/helpers.ts";

test("rotation grace: old secret works inside the window, not after it, and not at all with grace_s 0", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h" });
  const ing = await startIngress(app);
  const admin = await startAdmin(app, "boot");
  const send = async (secret: string, n: number) => {
    const body = JSON.stringify({ n });
    return (await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "application/json", ...signedHeaders(secret, body) }, body })).status;
  };
  const rotate = async (b: unknown) => (await fetch(`${admin.url}/api/hooks/${hook.id}/rotate`, { method: "POST", headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: JSON.stringify(b) })).json() as Promise<{ secret: string; previous_valid_until: number | null; error?: string }>;
  try {
    const old = hook.secret!;
    assert.equal(await send(old, 1), 202);
    const r1 = await rotate({});
    assert.ok(r1.previous_valid_until! > Date.now() + 86_000_000, "default grace is 24 h");
    assert.equal(await send(old, 2), 202, "old secret inside the grace");
    assert.equal(await send(r1.secret, 3), 202, "new secret works");
    const reasons = (app.db.prepare("SELECT auth_reason FROM events ORDER BY seq").all() as { auth_reason: string }[]).map((e) => e.auth_reason);
    assert.equal(reasons[1], "previous_secret");
    assert.notEqual(reasons[2], "previous_secret");
    app.db.prepare("UPDATE hooks SET prev_until=? WHERE id=?").run(Date.now() - 1, hook.id); // the window has passed
    assert.equal(await send(old, 4), 401, "old secret after the grace");
    const r2 = await rotate({ grace_s: 0 });
    assert.equal(r2.previous_valid_until, null);
    assert.equal(await send(r1.secret, 5), 401, "grace 0 revokes at once");
    assert.equal(await send(r2.secret, 6), 202);
    assert.equal((await rotate({ grace_s: 8 * 86_400 })).error !== undefined, true, "grace above 7 days refused");
    const aud = (app.db.prepare("SELECT data_json FROM audit WHERE action='hook.secret_rotated' ORDER BY seq").all() as { data_json: string }[]).map((r) => JSON.parse(r.data_json).grace_s);
    assert.deepEqual(aud, [86_400, 0]);
  } finally { await ing.close(); await admin.close(); }
});

test("CORE-11: the store refuses to update or delete a raw event", () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const { event_id } = app.ingress.store(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"a":1}'), authReason: "t", source: "t" });
  assert.throws(() => app.db.prepare("UPDATE events SET body=? WHERE id=?").run(Buffer.from('{"a":2}'), event_id), /raw events are immutable/);
  assert.throws(() => app.db.prepare("UPDATE events SET received_at=0 WHERE id=?").run(event_id), /raw events are immutable/);
  assert.throws(() => app.db.prepare("DELETE FROM events WHERE id=?").run(event_id), /raw events are immutable/);
  assert.equal(Buffer.from((app.db.prepare("SELECT body FROM events WHERE id=?").get(event_id) as { body: Uint8Array }).body).toString(), '{"a":1}');
});
