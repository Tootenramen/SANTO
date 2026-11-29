// A failed run that is run again joins the case its first try opened. If the second try reads the alert as worse (a lookup
// answers differently now), the case goes up with it; if it reads it as milder, the case stays where it was.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.ts";

async function twoTries(first: string, second: string) {
  const state = { sev: first, fail: true };
  const app = makeApp({ fetcher: (async (url: string) => {
    const look = String(url).includes("/rating");
    return { status: !look && state.fail ? 500 : 200, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify(look ? { sev: state.sev } : {})), truncated: false };
  }) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [
    { id: "look", type: "http", method: "GET", url: "https://example.org/rating" },
    { id: "open", type: "case", title: "bad login", severity: "{{ steps.look.output.body.sev }}" },
    { id: "send", type: "http", url: "https://example.org/x" },
  ] }).errors, []);
  const run = app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  Object.assign(state, { sev: second, fail: false });
  const again = app.engine.requeue(run, "alice");
  assert.ok(again.ok, String(again.error));
  await app.engine.idle();
  return app.db.prepare("SELECT severity FROM cases").all().map((c) => (c as { severity: string }).severity);
}

test("a re-run that reads worse raises the joined case", async () => {
  assert.deepEqual(await twoTries("medium", "critical"), ["critical"]);
});

test("a re-run that reads milder does not lower it", async () => {
  assert.deepEqual(await twoTries("high", "low"), ["high"]);
});

// The key can come from a lookup that had no answer on the first try. The case it opened has no key; the re-run knows it.
test("a joined case takes the key the re-run read, so a later alert with that key joins too", async () => {
  const state = { asset: "", fail: true };
  const app = makeApp({ fetcher: (async (url: string) => {
    const look = String(url).includes("/asset");
    return { status: !look && state.fail ? 500 : 200, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify(look ? { id: state.asset } : {})), truncated: false };
  }) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [
    { id: "look", type: "http", method: "GET", url: "https://example.org/asset" },
    { id: "open", type: "case", title: "bad login", severity: "high", correlate: { key: "{{ steps.look.output.body.id }}" } },
    { id: "send", type: "http", url: "https://example.org/x" },
  ] }).errors, []);
  const ingest = (n: number) => app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ n })), authReason: "t", source: "t" }).runs[0]!;
  const first = ingest(1);
  await app.engine.idle();
  Object.assign(state, { asset: "host-7", fail: false });
  assert.ok(app.engine.requeue(first, "alice").ok);
  await app.engine.idle();
  ingest(2);
  await app.engine.idle();
  assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n, 1);
});
