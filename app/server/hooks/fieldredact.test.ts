// CORE-6 proof: per-hook redaction before storage. Configured fields never reach the events table (raw bytes, parsed scope,
// dedup key, run records); the stored bytes' sha256 is what is audited; a body that cannot be parsed is dropped, not stored.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startIngress, startAdmin } from "../../tests/helpers.ts";
import { redactFields, checkRedactPaths } from "./fieldredact.ts";
import { createHash } from "node:crypto";

test("redactFields: nested paths, * over arrays and keys, missing paths ignored", () => {
  const v = { user: { name: "a", password: "p1" }, cards: [{ number: "4111", exp: "12/30" }, { number: "5500" }], other: 1 };
  const r = redactFields(v, ["user.password", "cards.*.number", "nope.x"]);
  assert.deepEqual(r.value, { user: { name: "a", password: "[redacted]" }, cards: [{ number: "[redacted]", exp: "12/30" }, { number: "[redacted]" }], other: 1 });
  assert.equal(r.count, 3);
  assert.equal(v.user.password, "p1", "input untouched");
  assert.deepEqual(checkRedactPaths(["a.b", "x.*.y"]), []);
  assert.equal(checkRedactPaths(["a..b"]).length, 1);
  assert.equal(checkRedactPaths("a").length, 1);
});

test("hook redaction: secrets in the payload never touch the database; workflows see [redacted]; unparseable bodies are dropped", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none", redact_paths: ["user.password", "cards.*.number"], dedup_path: "user.password", dedup_window_s: 60 });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "l", type: "log", message: "pw={{ event.body.user.password }} name={{ event.body.user.name }}" }] }).ok, true);
  const ing = await startIngress(app);
  try {
    const body = JSON.stringify({ user: { name: "bob", password: "hunter2-SECRET" }, cards: [{ number: "4111111111111111" }] });
    const r = await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "application/json" }, body });
    assert.equal(r.status, 202);
    await app.engine.idle();
    const ev = app.db.prepare("SELECT body, body_sha256, dedup_key FROM events").get() as { body: Uint8Array; body_sha256: string; dedup_key: string };
    const stored = Buffer.from(ev.body);
    assert.deepEqual(JSON.parse(stored.toString()), { user: { name: "bob", password: "[redacted]" }, cards: [{ number: "[redacted]" }] });
    assert.equal(ev.body_sha256, createHash("sha256").update(stored).digest("hex"), "the sha is of the stored (redacted) bytes");
    assert.equal(ev.dedup_key, "[redacted]");
    const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps").get() as { output_json: string }).output_json);
    assert.equal(out.message, "pw=[redacted] name=bob");
    const rec = JSON.parse((app.db.prepare("SELECT data_json FROM audit WHERE action='event.received'").get() as { data_json: string }).data_json);
    assert.deepEqual(rec.redacted, { fields: 2 });
    // The query string is redacted with the same paths.
    await fetch(`${ing.url}/hook/${hook.id}?password=not-a-secret&user=x`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    await app.engine.idle();
    assert.deepEqual(JSON.parse((app.db.prepare("SELECT query_json FROM events ORDER BY seq DESC LIMIT 1").get() as { query_json: string }).query_json), { password: "not-a-secret", user: "x" }, "only configured paths: user.password is not ?password");
    app.setHookRedaction(hook.id, ["user.password", "cards.*.number", "password"], "t");
    await fetch(`${ing.url}/hook/${hook.id}?password=hunter2-SECRET&user=x`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.deepEqual(JSON.parse((app.db.prepare("SELECT query_json FROM events ORDER BY seq DESC LIMIT 1").get() as { query_json: string }).query_json), { password: "[redacted]", user: "x" });
    // Headers too (lowercase names): a vendor's x-api-key header never reaches disk; other headers are kept.
    app.setHookRedaction(hook.id, ["user.password", "cards.*.number", "x-api-key"], "t");
    await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "application/json", "X-Api-Key": "hunter2-SECRET", "x-vendor": "acme" }, body: "{}" });
    const hdr = JSON.parse((app.db.prepare("SELECT headers_json FROM events ORDER BY seq DESC LIMIT 1").get() as { headers_json: string }).headers_json);
    assert.deepEqual({ k: hdr["x-api-key"], v: hdr["x-vendor"] }, { k: "[redacted]", v: "acme" });
    app.setHookRedaction(hook.id, ["user.password", "cards.*.number"], "t");
    // Form bodies are redacted field by field too; plain text cannot be, so it is dropped.
    await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "user=x&cards=y" });
    await fetch(`${ing.url}/hook/${hook.id}`, { method: "POST", headers: { "content-type": "text/plain" }, body: "password=hunter2-SECRET in a log line" });
    await app.engine.idle();
    const all = app.db.prepare("SELECT body FROM events ORDER BY seq").all().map((x) => Buffer.from((x as { body: Uint8Array }).body).toString());
    assert.equal(all.at(-1), "", "unparseable body dropped");
    const dump = JSON.stringify(app.db.prepare("SELECT * FROM events").all().map((x) => ({ ...x, body: Buffer.from((x as { body: Uint8Array }).body).toString() })))
      + JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT * FROM audit").all()) + JSON.stringify(app.db.prepare("SELECT shape_json FROM hooks").all());
    assert.doesNotMatch(dump, /hunter2|4111111111111111/);
    assert.equal(app.audit.verify().ok, true);
  } finally { await ing.close(); }
});

test("hook redaction over the admin API: set via PATCH (validated, audited), listed on the hook", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const admin = await startAdmin(app, "boot");
  try {
    const patch = (b: unknown) => fetch(`${admin.url}/api/hooks/${hook.id}`, { method: "PATCH", headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.status);
    assert.equal(await patch({ redact_paths: ["a..b"] }), 400);
    assert.equal(await patch({ redact_paths: ["token"] }), 200);
    const hooks = (await (await fetch(`${admin.url}/api/hooks`, { headers: { authorization: "Bearer boot" } })).json()) as { redact_paths: string[]; enabled: number }[];
    assert.deepEqual(hooks[0]!.redact_paths, ["token"]);
    assert.equal(hooks[0]!.enabled, 1, "a redaction-only PATCH leaves enabled alone");
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='hook.redaction_set'").get());
  } finally { await admin.close(); }
});

test("event search: substring over raw bodies, hook filter, wildcards literal, bounded query length", async () => {
  const app = makeApp();
  const h1 = app.createHook({ name: "a", auth: "none" }), h2 = app.createHook({ name: "b", auth: "none" });
  const put = (h: { id: string }, body: string) => app.ingress.store(app.ingress.hook(h.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(body), authReason: "t", source: "t" });
  put(h1, '{"ip":"203.0.113.77","user":"bob"}'); put(h2, '{"ip":"203.0.113.77"}'); put(h1, '{"ip":"198.51.100.1","note":"100%_sure"}');
  const admin = await startAdmin(app, "boot");
  try {
    const get = async (qs: string) => { const r = await fetch(`${admin.url}/api/events?${qs}`, { headers: { authorization: "Bearer boot" } }); return { status: r.status, body: (await r.json()) as { hook_id: string }[] }; };
    assert.equal((await get("q=203.0.113.77")).body.length, 2);
    assert.deepEqual((await get(`q=203.0.113.77&hook=${h1.id}`)).body.map((e) => e.hook_id), [h1.id]);
    assert.equal((await get("q=%25_")).body.length, 1, "% and _ match literally");
    assert.equal((await get("q=_")).status, 422);
  } finally { await admin.close(); }
});

test("redaction keeps every other byte: big integers, number formatting and spacing survive (security repro)", async () => {
  const { redactBody } = await import("./fieldredact.ts");
  const raw = '{"alert_id": 9007199254740993123, "score": 1.10, "user": {"password": "x", "name":"bob"}}';
  const r = redactBody("application/json", Buffer.from(raw), ["user.password"]);
  assert.equal(r.body.toString(), '{"alert_id": 9007199254740993123, "score": 1.10, "user": {"password": "[redacted]", "name":"bob"}}');
  assert.equal(r.count, 1);
});
