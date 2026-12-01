// "I checked": a person records that they looked in the other system after a run whose call was not confirmed, or one
// that was cut off. It re-runs nothing and keeps the run's record; it only lets that one warning be put away. So it takes
// a person's own session, a finished run, and happens once.
import test from "node:test";
import assert from "node:assert/strict";
import { watchBriefing } from "./briefing.ts";
import { makeApp, startAdmin } from "../tests/helpers.ts";

const BOOT = "tok", password = "correct horse battery";

test("only a signed-in person can record a check, once, on a finished run; the record names them and nothing else changes", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, BOOT);
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  const add = (id: string, status: string) => app.db.prepare("INSERT INTO runs (id, workflow_id, workflow_version, event_id, status, ctx_json, created_at, unconfirmed) VALUES (?, 'w', 1, 'evt_ab', ?, '{}', 1, 1)").run(id, status);
  const row = (id: string) => ({ ...(app.db.prepare("SELECT status, unconfirmed, checked_by, checked_at FROM runs WHERE id=?").get(id) as object) });
  const audited = () => (app.db.prepare("SELECT actor, data_json FROM audit WHERE action='run.checked' ORDER BY seq").all() as { actor: string; data_json: string }[]).map((a) => [a.actor, JSON.parse(a.data_json)]);
  try {
    add("run_aa", "succeeded");
    add("run_bb", "waiting_approval");
    const path = "/api/runs/run_aa/checked";
    assert.deepEqual([(await call(BOOT, "POST", path, {})).status, (await call(BOOT, "POST", path, {})).json.error], [403, "human_session_required"], "api.token before any user exists");
    const login = async (name: string) => String((await call(BOOT, "POST", "/api/login", { name, password })).json.token);
    assert.equal((await call(BOOT, "POST", "/api/users", { name: "root", role: "admin", password })).status, 201);
    const root = await login("root");
    const minted = await call(root, "POST", "/api/tokens", { name: "automation", scopes: ["read", "cases.write", "users.manage"] });
    assert.equal(minted.status, 201);
    assert.deepEqual((await call(String(minted.json.token), "POST", path, {})).json, { error: "human_session_required" }, "an admin's API token");
    assert.equal((await call(root, "POST", "/api/users", { name: "vi", role: "viewer", password })).status, 201);
    assert.equal((await call(await login("vi"), "POST", path, {})).status, 403, "a viewer");
    assert.deepEqual([row("run_aa"), audited()], [{ status: "succeeded", unconfirmed: 1, checked_by: null, checked_at: null }, []], "a refused request stores nothing");

    assert.deepEqual((await call(root, "POST", "/api/runs/run_cc/checked", {})).status, 404);
    assert.deepEqual((await call(root, "POST", "/api/runs/run_bb/checked", {})).json, { ok: false, error: "not_finished" }, "no later call is covered in advance");
    assert.equal((await call(root, "POST", path, { note: 7 })).status, 422);
    const link = "https://h.example/task/tsk_0123456789abcdef#t=SECRETSECRETSECRET";
    const before = Date.now();
    const done = await call(root, "POST", path, { note: `blocked, seen in the console ${link} ${"x".repeat(600)}`, checked_by: "someone else" });
    assert.equal(done.status, 200);
    assert.equal(done.json.checked_by, "root", "the name comes from the session, never from the body");
    assert.ok(done.json.checked_at >= before);
    assert.deepEqual(row("run_aa"), { status: "succeeded", unconfirmed: 1, checked_by: "root", checked_at: done.json.checked_at });
    const [[actor, data]] = audited() as [[string, { run: string; note: string }]];
    assert.deepEqual([actor, data.run, data.note.length], ["human:root", "run_aa", 500]);
    assert.ok(data.note.includes("#t=[masked]") && !data.note.includes("SECRETSECRET"), data.note);

    assert.deepEqual([(await call(root, "POST", path, {})).status, (await call(root, "POST", path, {})).json.error], [409, "already_checked"]);
    assert.equal(audited().length, 1);
    for (const r of [(await call(root, "GET", "/api/runs")).json.find((x: { id: string }) => x.id === "run_aa"), (await call(root, "GET", "/api/runs/run_aa")).json])
      assert.deepEqual([r.unconfirmed, r.checked_by, r.checked_at], [true, "root", done.json.checked_at]);
    assert.equal(app.audit.verify().ok, true);
  } finally { await admin.close(); }
});

test("a check settles the not-confirmed reason in the briefing, and no other", () => {
  const app = makeApp();
  const hook = app.createHook({ name: "edr", auth: "none" });
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ title: "widget moved", widget: "blue" })), authReason: "t", source: "t" }).event_id;
  const tick = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ title: "tick", n: 1 })), authReason: "t", source: "t" }).event_id;
  app.db.exec("DROP TRIGGER events_no_update");
  app.db.prepare("UPDATE events SET hook_id='schedule' WHERE id=?").run(tick);
  const add = app.db.prepare("INSERT INTO runs (id, workflow_id, workflow_version, event_id, status, ctx_json, created_at, unconfirmed) VALUES (?, 'w', 1, ?, ?, '{}', 1, 1)");
  add.run("run_aa", id, "succeeded");
  add.run("run_bb", tick, "succeeded");
  const brief = () => { const b = watchBriefing(app.db, (e) => app.ingress.scopeOf(e), { now: Date.now() + 1000 }); return [b.needs_you.map((i) => [i.event_id === tick, i.unconfirmed]).sort(), b.quiet_ticks]; };
  assert.deepEqual(brief(), [[[false, true], [true, true]], 0]);
  for (const r of ["run_aa", "run_bb"]) assert.equal(app.engine.markChecked(r, "ana").ok, true);
  assert.deepEqual(brief(), [[[false, false]], 1], "the event stays to be looked at; the tick has nothing left");
  app.db.prepare("UPDATE runs SET status='failed' WHERE id='run_bb'").run();
  assert.deepEqual(brief(), [[[false, false], [true, false]], 0], "a failed run is still open after a check");
});
