// A step's timeout_ms must reach the whole request: the fetch's own total deadline (30 s) used to cut longer ones.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

test("a web step's timeout_ms also sets the total deadline, between 30 and 60 seconds", async () => {
  const seen: [number | undefined, number | undefined][] = [];
  const app = makeApp({ fetcher: (async (_u: string, o: { timeoutMs?: number; totalTimeoutMs?: number }) => { seen.push([o.timeoutMs, o.totalTimeoutMs]); return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; }) as never });
  const hook = app.createHook({ name: "h", auth: "none" });
  const step = (id: string, more: object) => ({ id, type: "http", method: "GET", url: "https://api.example.test/x", ...more });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: ["api.example.test"] }, steps: [
    step("plain", {}), step("longer", { timeout_ms: 45_000 }), step("huge", { timeout_ms: 3_600_000 }),
  ] }).errors, []);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  assert.deepEqual(seen, [[10_000, 30_000], [45_000, 45_000], [60_000, 60_000]]);
});
