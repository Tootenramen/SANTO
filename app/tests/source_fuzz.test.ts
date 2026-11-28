import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "./helpers.ts";
import { rng, value } from "../qa/fuzz/admin.ts";
import { SOURCE_LIMITS } from "../server/hooks/sources.ts";

// Fuzz of poll-source RESPONSES (the polled API is outside our control). CONTRACT: poll() never throws; a bad response is a
// recorded failure with backoff, never a crash; at most max_items events per poll; the secret used in the URL and headers
// never appears in the audit log or the source status; Object.prototype untouched; the audit chain verifies.
test("source fuzz: hostile poll responses are bounded failures; the secret never leaks into audit or status", { timeout: 120_000 }, async () => {
  const r = rng(41);
  let reply: { status: number; body: string; headers?: Record<string, string> } = { status: 200, body: "[]" };
  const target = await listen((_req, res) => { res.writeHead(reply.status, { "content-type": "application/json", ...(reply.headers ?? {}) }); res.end(reply.body); });
  try {
    let clock = 1_800_000_000_000;
    const app = makeApp({ now: () => clock });
    const SECRET = "src-secret-value-0123456789";
    app.secrets.set("SRC_KEY", SECRET);
    const s = app.sources.create({ name: "fz", url: `${target.url}/feed?key={{ secrets.SRC_KEY }}`, interval_s: 30, headers: { authorization: "Bearer {{ secrets.SRC_KEY }}" },
      items_path: "data.items", id_path: "id", egress_allow: [`127.0.0.1:${target.port}`], max_items: 50 });
    assert.equal(s.ok, true, JSON.stringify(s));
    const events = () => (app.db.prepare("SELECT COUNT(*) n FROM events WHERE hook_id=?").get(s.hook_id!) as { n: number }).n;
    const bad: string[] = [];
    for (let i = 0; i < 120; i++) {
      const k = r.int(9);
      reply = k === 0 ? { status: 200, body: "not json {" }
        : k === 1 ? { status: r.pick([301, 302, 404, 500, 503]), body: SECRET, headers: { location: "http://169.254.169.254/latest/meta-data" } }
        : k === 2 ? { status: 200, body: JSON.stringify({ data: { items: Array.from({ length: 2000 }, (_, j) => ({ id: `${i}-${j}` })) } }) }
        : k === 3 ? { status: 200, body: JSON.stringify({ data: { items: value(r) } }) }
        : k === 4 ? { status: 200, body: `{"data":{"items":[{"id":{"__proto__":{"polluted":1}}},{"__proto__":{"polluted":1},"id":"p${i}"}]}}` }
        : k === 5 ? { status: 200, body: JSON.stringify({ data: { items: [{ id: "x".repeat(5000) }, { id: null }, { id: [1, 2] }, { id: { a: 1 } }] } }) }
        : k === 6 ? { status: 200, body: "[".repeat(3000) + "]".repeat(3000) }
        : { status: 200, body: JSON.stringify(value(r)) };
      const before = events();
      let res: { status: string; new_events: number }[] = [];
      try { res = await app.sources.poll(); } catch (e) { bad.push(`#${i} poll threw ${(e as Error).message.slice(0, 100)}`); }
      if (events() - before > 50) bad.push(`#${i} ingested ${events() - before} events (> max_items 50)`);
      for (const x of res) if (x.status.includes(SECRET)) bad.push(`#${i} status leaks the secret`);
      clock += SOURCE_LIMITS.maxBackoffS * 1000 + 1; // always due again
    }
    const audit = JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all());
    const status = JSON.stringify(app.db.prepare("SELECT last_status FROM sources").all());
    assert.deepEqual(bad, []);
    assert.ok(!audit.includes(SECRET), "the source secret is in the audit log");
    assert.ok(!status.includes(SECRET), "the source secret is in the source status");
    assert.equal(Object.hasOwn(Object.prototype, "polluted"), false);
    assert.ok(app.audit.verify().ok);
  } finally { await target.close(); }
});
