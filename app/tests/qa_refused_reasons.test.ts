// A hook says what it turned away. server/hooks/refused.test.ts covers a bad key, a declared size and a disabled hook; a
// tool can also be turned away by the rate limit, a full queue, the throttle after many failures, a form it does not fit,
// or a body that grows past the limit without saying its size. Each of those must show too.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AUTH_FAILS_PER_MIN } from "../server/hooks/ingress.ts";
import { makeApp, startIngress } from "./helpers.ts";

test("every way a hook turns a request away shows on that hook", async () => {
  const clock = 1_800_000_000_000;
  const app = makeApp({ now: () => clock });
  const ing = await startIngress(app);
  try {
    const last = (id: string) => { const r = app.ingress.refusalsOf(id); return r && [r.count, r.status, r.reason]; };
    const post = async (url: string, headers: Record<string, string> = {}, body = "{}") => (await fetch(ing.url + url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body })).status;

    const slow = app.createHook({ name: "slow", auth: "none", rate_per_min: 1 });
    assert.equal(await post(slow.url), 202);
    assert.equal(await post(slow.url, {}, '{"n":2}'), 429);
    assert.deepEqual(last(slow.id), [1, 429, "rate-limited"]);

    const formed = app.createHook({ name: "formed", auth: "none" });
    app.setHookForm(formed.id, { title: "t", schema: { type: "object", required: ["a"], properties: { a: { type: "string" } } } }, "alice");
    assert.equal(await post(formed.url, {}, "not json"), 422);
    assert.deepEqual(last(formed.id), [1, 422, "not-the-form"]);
    assert.equal(await post(formed.url, {}, '{"a":1}'), 422);
    assert.deepEqual(last(formed.id), [2, 422, "not-the-form"]);

    const small = app.createHook({ name: "small", auth: "none", max_body: 1024 });
    const chunked = await new Promise<number | string>((resolve) => {
      const rq = http.request(ing.url + small.url, { method: "POST", agent: false, headers: { "content-type": "application/json" } }, (rs) => { rs.resume(); resolve(rs.statusCode!); });
      rq.on("error", (e) => resolve((e as NodeJS.ErrnoException).code ?? "error")); // the server may cut the upload off
      rq.write("x".repeat(600)); rq.write("x".repeat(600)); rq.end();
    });
    assert.notEqual(chunked, 202);
    assert.deepEqual(last(small.id), [1, 413, "too-large"]);

    // The throttle, reached once with requests that carry no key and once with a wrong one.
    for (const [name, headers] of [["nokey", {}], ["wrongkey", { authorization: "Bearer nope" }]] as const) {
      const keyed = app.createHook({ name, auth: "bearer" });
      for (let i = 0; i < AUTH_FAILS_PER_MIN; i++) assert.equal(await post(keyed.url, headers), 401);
      assert.deepEqual(last(keyed.id), [AUTH_FAILS_PER_MIN, 401, name === "nokey" ? "missing-header" : "bad-bearer"]);
      assert.equal(await post(keyed.url, headers), 429);
      assert.deepEqual(last(keyed.id), [AUTH_FAILS_PER_MIN + 1, 429, "too-many-failures"]);
    }
  } finally { await ing.close(); }

  const full = makeApp({ maxBacklog: 0 });
  const busy = await startIngress(full);
  try {
    const hook = full.createHook({ name: "h", auth: "none" });
    assert.equal((await fetch(busy.url + hook.url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 429);
    assert.deepEqual([full.ingress.refusalsOf(hook.id)!.status, full.ingress.refusalsOf(hook.id)!.reason], [429, "busy"]);
  } finally { await busy.close(); }
});
