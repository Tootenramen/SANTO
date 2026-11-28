// PAR-6 data tables proof: lookup/upsert/delete steps, TTL expiry, limits, and taint that survives storage (AI-derived data
// written to a table cannot reach an http step in a later run without an approval after the lookup).
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";
import { TABLE_LIMITS } from "./tables.ts";
import type { AIProvider } from "../ai/provider.ts";

const ai: AIProvider = { name: "fixed", async complete() { return { text: '{"verdict":"malicious"}', model: "m", provider: "fixed" }; } };

function setup(clock: { t: number }) {
  const app = makeApp({ ai, now: () => clock.t });
  const hook = app.createHook({ name: "h", auth: "none" });
  const fire = async (body: unknown) => {
    const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" });
    await app.engine.idle();
    return app.db.prepare("SELECT id,workflow_id,status,error FROM runs WHERE event_id=? ORDER BY created_at").all(ev.event_id as string).map((r) => ({ ...r })) as { id: string; workflow_id: string; status: string; error: string | null }[];
  };
  const out = (run: string, step: string) => JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id=?").get(run, step) as { output_json: string }).output_json);
  return { app, hook, fire, out };
}

test("tables: watchlist lookup, first-seen upsert with TTL as a suppression window, delete", async () => {
  const clock = { t: 1_800_000_000_000 };
  const { app, hook, fire, out } = setup(clock);
  app.tables.create("vip_users", "people who get paged, not ticketed", "alice");
  app.tables.upsert("vip_users", "ceo@example.com", { tier: 1 }, { tainted: false, by: "alice" });
  app.tables.create("seen_ips", "first-seen indicators", "alice");
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "vip", type: "lookup", table: "vip_users", key: "{{ event.body.user }}" },
    { id: "seen", type: "lookup", table: "seen_ips", key: "{{ event.body.ip }}" },
    { id: "page", type: "log", when: "steps.vip.output.found && !steps.seen.output.found", message: "page tier {{ steps.vip.output.value.tier }}" },
    { id: "remember", type: "table_upsert", table: "seen_ips", key: "{{ event.body.ip }}", value: { user: "{{ event.body.user }}" }, ttl_s: 3600 },
  ] }).ok, true);
  const [r1] = await fire({ user: "ceo@example.com", ip: "198.51.100.7" });
  assert.equal(r1!.status, "succeeded", String(r1!.error));
  assert.equal(out(r1!.id, "vip").found, true);
  assert.deepEqual(out(r1!.id, "page"), { message: "page tier 1" });
  const [r2] = await fire({ user: "ceo@example.com", ip: "198.51.100.7" });
  assert.equal(app.db.prepare("SELECT status FROM run_steps WHERE run_id=? AND step_id='page'").get(r2!.id)!.status, "skipped", "suppressed inside the window");
  clock.t += 3601_000;
  const [r3] = await fire({ user: "ceo@example.com", ip: "198.51.100.7" });
  assert.deepEqual(out(r3!.id, "page"), { message: "page tier 1" }, "window expired: pages again");
  assert.deepEqual(app.tables.get("seen_ips", "198.51.100.7")!.value, { user: "ceo@example.com" });
  assert.equal(app.tables.remove("seen_ips", "198.51.100.7", "alice"), true);
  assert.equal(app.tables.get("seen_ips", "198.51.100.7"), undefined);
  assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='table.upsert' AND actor='engine'").get());
  assert.equal(app.audit.verify().ok, true);
});

test("tables: AI-derived rows stay tainted across runs; reading one needs a later approval before http", async () => {
  const sent: string[] = [];
  const target = await listen((req, res) => { sent.push(req.url!); res.end("{}"); });
  try {
    const clock = { t: 1_800_000_000_000 };
    const { app, hook, fire } = setup(clock);
    app.tables.create("verdicts", "", "alice");
    assert.equal(app.saveWorkflow({ id: "writer", name: "writer", trigger: { hook: hook.id, when: "event.body.kind == 'write'" }, steps: [
      { id: "t", type: "ai", instruction: "verdict", input: "{{ event.body }}" },
      { id: "store", type: "table_upsert", table: "verdicts", key: "{{ event.body.ip }}", value: "{{ steps.t.output.json.verdict }}" },
    ] }).ok, true);
    assert.equal(app.saveWorkflow({ id: "reader", name: "reader", trigger: { hook: hook.id, when: "event.body.kind == 'read'" }, steps: [
      { id: "v", type: "lookup", table: "verdicts", key: "{{ event.body.ip }}" },
      { id: "block", type: "http", method: "POST", url: `${target.url}/block`, body: { ip: "{{ event.body.ip }}", verdict: "{{ steps.v.output.value }}" } },
    ] }).ok, true);
    assert.equal(app.saveWorkflow({ id: "reader2", name: "reader2", trigger: { hook: hook.id, when: "event.body.kind == 'read'" }, steps: [
      { id: "v", type: "lookup", table: "verdicts", key: "{{ event.body.ip }}" },
      { id: "ok", type: "approval", message: "Block {{ event.body.ip }}?" },
      { id: "block", type: "http", method: "POST", url: `${target.url}/block2`, body: { verdict: "{{ steps.v.output.value }}" } },
    ] }).ok, true);
    assert.equal((await fire({ kind: "write", ip: "203.0.113.5" }))[0]!.status, "succeeded");
    assert.equal(app.tables.get("verdicts", "203.0.113.5")!.tainted, true);
    const runs = await fire({ kind: "read", ip: "203.0.113.5" });
    const bad = runs.find((r) => r.workflow_id === "reader")!;
    assert.equal(bad.status, "failed");
    assert.match(String(bad.error), /tainted_input_requires_approval/);
    assert.deepEqual(sent, [], "nothing sent without an approval after the lookup");
    const ok = runs.find((r) => r.workflow_id === "reader2")!;
    assert.equal(ok.status, "waiting_approval");
    const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(ok.id) as { id: string };
    assert.equal(app.engine.decide(apr.id, "approved", "bob").ok, true);
    await app.engine.idle();
    assert.deepEqual(sent, ["/block2"]);
    // A human overwriting the row clears the taint.
    app.tables.upsert("verdicts", "203.0.113.5", "benign", { tainted: false, by: "alice" });
    sent.length = 0;
    await fire({ kind: "read", ip: "203.0.113.5" });
    assert.deepEqual(sent, ["/block"]);
  } finally { await target.close(); }
});

test("tables: validation and limits", () => {
  const { app } = setup({ t: 1 });
  assert.throws(() => app.tables.create("Bad Name", "", "a"), /table name/);
  app.tables.create("t1", "", "a");
  assert.throws(() => app.tables.create("t1", "", "a"), /exists/);
  assert.throws(() => app.tables.upsert("nope", "k", 1, { tainted: false, by: "a" }), /no table/);
  assert.throws(() => app.tables.upsert("t1", "", 1, { tainted: false, by: "a" }), /key must be/);
  assert.throws(() => app.tables.upsert("t1", "k", "x".repeat(TABLE_LIMITS.rowBytes), { tainted: false, by: "a" }), /larger than/);
  assert.throws(() => app.tables.upsert("t1", "k", 1, { tainted: false, by: "a", ttl_s: -1 }), /ttl_s/);
  const r = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: "*" }, steps: [{ id: "a", type: "lookup", table: "BAD" }, { id: "b", type: "table_upsert", table: "t1", key: "k" }] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.filter((e) => /table|key|value/.test(e)).length, 3);
});

test("tables over HTTP: create, bulk upsert/delete in one transaction (all or nothing), list rows", async () => {
  const { startAdmin } = await import("../../tests/helpers.ts");
  const { app } = setup({ t: 1_800_000_000_000 });
  const admin = await startAdmin(app, "boot");
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  try {
    assert.equal((await call("POST", "/api/tables", { name: "vip_users", description: "VIPs" })).status, 201);
    assert.equal((await call("POST", "/api/tables", { name: "vip_users" })).status, 409);
    assert.deepEqual((await call("POST", "/api/tables/vip_users/rows", { rows: [{ key: "a@example.com", value: { tier: 1 } }, { key: "b@example.com", value: { tier: 2 } }] })).body, { upserted: 2, deleted: 0 });
    const bad = await call("POST", "/api/tables/vip_users/rows", { rows: [{ key: "c@example.com", value: 1 }, { key: "", value: 2 }], delete: ["a@example.com"] });
    assert.equal(bad.status, 422);
    const rows = await call("GET", "/api/tables/vip_users");
    assert.deepEqual(rows.body.rows.map((r: { key: string; tainted: boolean }) => `${r.key}:${r.tainted}`), ["a@example.com:false", "b@example.com:false"], "the failed batch changed nothing");
    assert.deepEqual((await call("POST", "/api/tables/vip_users/rows", { delete: ["a@example.com", "zz"] })).body, { upserted: 0, deleted: 1 });
    assert.equal((await call("GET", "/api/tables")).body[0].rows, 1);
    assert.equal((await call("GET", "/api/tables/nope")).status, 404);
    assert.equal(app.audit.verify().ok, true);
  } finally { await admin.close(); }
});

test("tables over HTTP: every API write is one attributable audit row with keys, never values", async () => {
  const { startAdmin } = await import("../../tests/helpers.ts");
  const { app } = setup({ t: 1_800_000_000_000 });
  const admin = await startAdmin(app, "boot");
  try {
    const H = { authorization: "Bearer boot", "content-type": "application/json" };
    await fetch(`${admin.url}/api/tables`, { method: "POST", headers: H, body: JSON.stringify({ name: "suppress" }) });
    await fetch(`${admin.url}/api/tables/suppress/rows`, { method: "POST", headers: H, body: JSON.stringify({ rows: [{ key: "203.0.113.9", value: { why: "secret-reason-xyz" } }], delete: ["nope"] }) });
    const row = app.db.prepare("SELECT actor, data_json FROM audit WHERE action='table.rows_written'").get() as { actor: string; data_json: string };
    const d = JSON.parse(row.data_json);
    assert.deepEqual({ ...d, by: undefined }, { table: "suppress", upserted: ["203.0.113.9"], deleted: [], by: undefined });
    assert.equal(row.actor, `user:${d.by}`, "attributed to the authenticated principal");
    assert.doesNotMatch(JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()), /secret-reason-xyz/);
  } finally { await admin.close(); }
});

test("audit listeners (SSE) see committed rows only: a rolled-back transaction's rows are never emitted", async () => {
  const { app } = setup({ t: 1 });
  const seen: string[] = [];
  app.audit.listeners.add((e) => seen.push(e.action));
  app.audit.append("t", "outside.tx", {});
  app.db.exec("BEGIN");
  app.audit.append("t", "inside.rolled_back", {});
  app.db.exec("ROLLBACK");
  app.db.exec("BEGIN");
  app.audit.append("t", "inside.committed", {});
  app.db.exec("COMMIT");
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen, ["outside.tx", "inside.committed"]);
  assert.equal(app.audit.verify().ok, true);
});
