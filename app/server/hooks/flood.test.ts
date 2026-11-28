// SEC-9: forged traffic cannot spend a hook's rate budget, a failing address is cut off, and a flood cannot flood the audit chain.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeApp, startIngress, post, signedHeaders } from "../../tests/helpers.ts";
import { AUTH_FAILS_PER_MIN, NOISE_ROWS } from "./ingress.ts";

test("ingress flood: rate budget charged after auth; per-address failure budget; rejected rows rolled up", async () => {
  let clock = 1_800_000_000_000;
  const app = makeApp({ now: () => clock });
  const ing = await startIngress(app);
  try {
    assert.deepEqual([AUTH_FAILS_PER_MIN, NOISE_ROWS], [30, 5]);
    const hook = app.createHook({ name: "h", rate_per_min: 3 });
    const url = `${ing.url}${hook.url}`;
    const forged: number[] = [];
    for (let i = 0; i < 35; i++) forged.push((await post(url, { i }, { "x-santo-signature": `t=${Math.floor(clock / 1000)},v1=${"0".repeat(64)}` })).status);
    assert.deepEqual(forged.slice(0, 30), Array(30).fill(401));
    assert.deepEqual(forged.slice(30), Array(5).fill(429), "the address is cut off after 30 failures a minute");
    // The real sender comes from another address (127.0.0.2): the attacker's cutoff must not touch it.
    const signed = (n: number) => new Promise<number>((resolve, reject) => {
      const raw = JSON.stringify({ n });
      const r = http.request(url, { method: "POST", localAddress: "127.0.0.2", headers: { "content-type": "application/json", ...signedHeaders(hook.secret!, raw, Math.floor(clock / 1000)) } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      r.on("error", reject); r.end(raw);
    });
    assert.deepEqual([await signed(1), await signed(2), await signed(3), await signed(4)], [202, 202, 202, 429], "35 forged requests did not spend the real sender's 3/min");

    const rows = (a: string) => (app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action=?").get(a) as { n: number }).n;
    assert.equal(rows("hook.rejected"), 5, "only the first 5 rejections of the minute are written in full");
    assert.equal(rows("hook.auth_throttled"), 5);
    clock += 61_000;
    app.tick();
    const roll = app.db.prepare("SELECT data_json FROM audit WHERE action='hook.rejected.rollup'").get() as { data_json: string };
    assert.equal(JSON.parse(roll.data_json).suppressed, 25, "the other 25 are one rollup row");
    assert.equal(rows("hook.auth_throttled.rollup"), 0, "exactly 5 throttled: nothing suppressed");
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM events").get() as { n: number }).n, 3, "rejected requests store nothing");
    assert.equal(await signed(5), 202, "the budget refills");
    assert.equal(app.audit.verify().ok, true);
  } finally { await ing.close(); }
});
