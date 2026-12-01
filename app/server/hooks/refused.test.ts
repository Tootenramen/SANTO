// A tool pointed at a hook and refused must not look like a tool that never sent: the hook says what it turned away.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress, startAdmin } from "../../tests/helpers.ts";

type Listed = { id: string; events: number; refused?: { count: number; first_at: number; last_at: number; status: number; reason: string } };

test("the hook list says what each hook refused, in the server's own words, and stores nothing", async () => {
  let clock = 1_800_000_000_000;
  const app = makeApp({ now: () => clock });
  const ing = await startIngress(app);
  const admin = await startAdmin(app, "boot");
  try {
    const keyed = app.createHook({ name: "keyed", auth: "bearer" });
    const small = app.createHook({ name: "small", auth: "none", max_body: 1024 });
    const off = app.createHook({ name: "off", auth: "none" });
    const quiet = app.createHook({ name: "quiet", auth: "none" });
    const decoy = app.createHook({ name: "decoy", auth: "santo", canary: true });
    app.db.prepare("UPDATE hooks SET enabled=0 WHERE id=?").run(off.id);
    const post = async (url: string, headers: Record<string, string> = {}, body = "{}") => (await fetch(ing.url + url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body })).status;
    const listed = async () => {
      const text = await (await fetch(`${admin.url}/api/hooks`, { headers: { authorization: "Bearer boot" } })).text();
      return { text, by: new Map((JSON.parse(text) as Listed[]).map((h) => [h.id, h])) };
    };

    assert.equal(await post(keyed.url), 401);
    clock += 1000;
    assert.equal(await post(keyed.url, { authorization: "Bearer sent-by-the-wrong-tool" }), 401);
    assert.equal(await post(small.url, {}, JSON.stringify({ pad: "x".repeat(4000) })), 413);
    assert.equal(await post(off.url), 404);
    assert.equal(await post(decoy.url), 404);
    assert.equal(await post("/hook/hk_no_such_hook"), 404);

    const { text, by } = await listed();
    assert.deepEqual(by.get(keyed.id)!.refused, { count: 2, first_at: clock - 1000, last_at: clock, status: 401, reason: "bad-bearer" });
    assert.deepEqual([by.get(small.id)!.refused!.status, by.get(small.id)!.refused!.reason], [413, "too-large"]);
    assert.deepEqual([by.get(off.id)!.refused!.status, by.get(off.id)!.refused!.reason], [404, "hook-disabled"]);
    assert.equal(by.get(quiet.id)!.refused, undefined);
    assert.equal(by.get(decoy.id)!.refused, undefined, "a decoy looks like a hook nothing was sent to");
    assert.ok(!text.includes("sent-by-the-wrong-tool"), "nothing the sender wrote is kept");
    assert.equal(app.ingress.refusalsOf("hk_no_such_hook"), undefined);
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n, 0);
  } finally { await ing.close(); await admin.close(); }
});
