// A sender chooses how deeply an event's JSON is nested, and nesting costs two bytes a level. Found by security 2026-11-28:
// from about 4,800 levels (10 KB) the raw event is stored, starting its run throws, the sender gets a 500, and the retry gets
// "200 duplicate": the alert is kept and no workflow ever sees it. Either safe answer closes this: refuse the request and
// store nothing, or accept it and run every workflow that matches.
// A test marked `todo` is an OPEN GAP (core's code): it runs, it fails, and it does not turn the suite red. Whoever closes
// the gap removes the mark. Never remove a case to get green.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, post, startIngress } from "../../tests/helpers.ts";

async function deliver(depth: number) {
  const app = makeApp({ dbPath: ":memory:" });
  const server = await startIngress(app);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    for (const id of ["first", "second"]) assert.equal(app.saveWorkflow({ id, name: id, trigger: { hook: hook.id }, steps: [{ id: "open", type: "case", title: id, severity: "high" }] }).ok, true);
    const body = `{"alert":"Defender real-time protection was disabled","pad":${"[".repeat(depth)}${"]".repeat(depth)}}`;
    const send = () => post(`${server.url}/hook/${hook.id}`, body, { "idempotency-key": "alert-1" });
    const first = await send(), retry = await send();
    await app.engine.idle();
    const count = (table: "events" | "runs") => (app.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    return { first: first.status, retry: retry.status, events: count("events"), runs: count("runs") };
  } finally { await server.close(); app.db.close(); }
}

test("deep event: control, an ordinarily nested event runs every workflow once, and the retry is a duplicate", async () => {
  assert.deepEqual(await deliver(40), { first: 202, retry: 200, events: 1, runs: 2 });
});

for (const depth of [6_000, 100_000])
  test(`deep event: nesting of ${depth} is either refused with nothing stored, or processed`, { todo: "core: server/hooks/ingress.ts, server/engine/engine.ts" }, async () => {
    const r = await deliver(depth);
    if (r.first >= 400 && r.first < 500) assert.deepEqual([r.retry >= 400 && r.retry < 500, r.events, r.runs], [true, 0, 0], JSON.stringify(r));
    else assert.deepEqual([r.first, r.events, r.runs], [202, 1, 2], JSON.stringify(r));
  });
