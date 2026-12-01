// A polled item is written out again before it is stored, so a large id rounded while reading the source's reply would be
// stored, deduplicated and acted on under another id. server/hooks/exact_json.test.ts does not go through a source.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "./helpers.ts";

const A = "1234567890123456789", B = "1234567890123456788"; // both round to the same number

test("two polled items whose large ids differ only in the last digit are two events, each under its own digits", async () => {
  const target = await listen((_req, res) => { res.end(`[{"id":${A},"device":${A}},{"id":${B},"device":${B}}]`); });
  try {
    const app = makeApp();
    const s = app.sources.create({ name: "big", url: `${target.url}/alerts`, interval_s: 60, id_path: "id", egress_allow: [`127.0.0.1:${target.port}`] });
    assert.deepEqual(s.errors ?? [], []);
    app.saveWorkflow({ id: "w", name: "w", trigger: { hook: s.hook_id! }, steps: [{ id: "l", type: "log", message: "device {{ event.body.device }}" }] });
    assert.deepEqual((await app.sources.poll()).map((r) => [r.status, r.new_events]), [["ok", 2]]);
    await app.engine.idle();
    const stored = (app.db.prepare("SELECT body FROM events").all() as { body: Uint8Array }[]).map((r) => Buffer.from(r.body).toString("utf8")).sort();
    assert.equal(stored.length, 2);
    assert.ok(stored[0]!.includes(B) && stored[1]!.includes(A), stored.join(" | "));
  } finally { await target.close(); }
});
