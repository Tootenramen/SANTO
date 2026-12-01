// SEC-1 wiring + CORE-9 routes: bootstrap token only until a user exists; login; per-role 403; approver identity from the
// principal (never the body); packs/queue/dry-run/dead-letter routes.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin } from "../../tests/helpers.ts";
import { setStreamBeat } from "./admin.ts";

test("SSE /api/stream: header-authenticated, one event per audit row, cut off when the session is revoked", { timeout: 10_000 }, async () => { // fails (not hangs) if revocation breaks
  setStreamBeat(50);
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  try {
    const H = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
    await fetch(`${admin.url}/api/users`, { method: "POST", headers: H("boot"), body: JSON.stringify({ name: "vee", role: "viewer", password: "correct horse battery" }) });
    const tok = ((await (await fetch(`${admin.url}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "vee", password: "correct horse battery" }) })).json()) as { token: string }).token;
    assert.equal((await fetch(`${admin.url}/api/stream`)).status, 401);
    const r = await fetch(`${admin.url}/api/stream`, { headers: H(tok) });
    assert.equal(r.headers.get("content-type"), "text/event-stream");
    const reader = r.body!.getReader();
    let text = "";
    const until = async (pred: () => boolean) => { while (!pred()) { const c = await reader.read(); if (c.done) return false; text += new TextDecoder().decode(c.value); } return true; };
    app.audit.append("system", "probe.event", { n: 42 });
    assert.equal(await until(() => text.includes("probe.event")), true);
    assert.match(text, /event: audit\ndata: \{"seq":\d+,"ts":\d+,"actor":"system","action":"probe.event","data":\{"n":42\}\}/);
    app.db.prepare("UPDATE tokens SET revoked_at=1").run(); // revoke every session
    // Bounded: if revocation breaks, this fails in 3 s and the finally still closes the server (an abandoned read kept the file alive).
    const ended = await Promise.race([until(() => false), new Promise<string>((r) => { const t = setTimeout(() => r("timeout"), 3000); t.unref(); })]);
    assert.equal(ended, false, "the stream ends after the next heartbeat");
    assert.equal(app.audit.listeners.size, 0, "listener removed");
  } finally { setStreamBeat(15_000); await admin.close(); }
});

test("admin: cross-site requests are refused (foreign Origin -> 403, non-JSON body -> 415) before login can be throttled", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  try {
    const post = (headers: Record<string, string>, body: string) => fetch(`${admin.url}/api/login`, { method: "POST", headers, body }).then((r) => r.status);
    const creds = JSON.stringify({ name: "root", password: "x" });
    assert.equal(await post({ origin: "https://evil.example", "content-type": "application/json" }, creds), 403);
    assert.equal(await post({ "content-type": "text/plain" }, creds), 415);
    assert.equal(await post({ "content-type": "application/x-www-form-urlencoded" }, creds), 415);
    assert.equal(await post({ "content-type": "application/json; charset=utf-8", origin: admin.url }, creds), 401, "same-origin JSON reaches the login check");
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='login.failed'").get() as { n: number }).n, 1, "the refused requests never counted as failures");
  } finally { await admin.close(); }
});

test("admin: API tokens (shown once, scoped, revocable), user listing, role change, offboarding kills sessions", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  const call = async (method: string, path: string, tok: string | null, body?: unknown) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any, cache: r.headers.get("cache-control") };
  };
  try {
    await call("POST", "/api/users", "boot", { name: "root", role: "admin", password: "correct horse battery" });
    const root = (await call("POST", "/api/login", null, { name: "root", password: "correct horse battery" })).json.token;
    const ana = (await call("POST", "/api/users", root, { name: "ana", role: "analyst", password: "correct horse battery" })).json.id as string;
    const anaS = (await call("POST", "/api/login", null, { name: "ana", password: "correct horse battery" })).json.token;

    const minted = await call("POST", "/api/tokens", anaS, { name: "ci", scopes: ["read"] });
    assert.equal(minted.status, 201);
    assert.equal(minted.cache, "no-store");
    assert.equal((await call("GET", "/api/me", minted.json.token)).json.permissions.join(), "read", "the token carries only its scopes");
    assert.equal((await call("POST", "/api/workflows", minted.json.token, { id: "w" })).status, 403);
    assert.equal((await call("POST", "/api/tokens", anaS, { name: "x", scopes: ["users.manage"] })).status, 422, "scopes cannot exceed the role");
    const listed = (await call("GET", "/api/tokens", anaS)).json as { id: string; scopes: string[] }[];
    assert.ok(listed.some((t) => t.id === minted.json.id && t.scopes.join() === "read"));
    // The whole 43-char secret (base64url may itself contain "_", so split("_")[2] was a random fragment: a flaky check).
    assert.ok(!JSON.stringify(listed).includes(minted.json.token.slice(`hf_${minted.json.id}_`.length)), "plaintext is never listed");
    assert.equal((await call("DELETE", `/api/tokens/${minted.json.id}`, anaS)).status, 200);
    assert.equal((await call("GET", "/api/me", minted.json.token)).status, 401, "revoked immediately");

    assert.equal((await call("GET", "/api/users", anaS)).status, 403);
    assert.deepEqual(((await call("GET", "/api/users", root)).json as { name: string }[]).map((u) => u.name), ["ana", "root"]);
    assert.equal((await call("PATCH", `/api/users/${ana}`, root, { role: "viewer" })).json.role, "viewer");
    assert.equal((await call("GET", "/api/me", anaS)).json.role, "viewer", "a demotion applies to live sessions at once");
    assert.equal((await call("PATCH", `/api/users/${ana}`, root, { disabled: true })).status, 200);
    assert.equal((await call("GET", "/api/me", anaS)).status, 401, "offboarding kills sessions");
    const rootId = ((await call("GET", "/api/users", root)).json as { id: string; name: string }[]).find((u) => u.name === "root")!.id;
    assert.equal((await call("PATCH", `/api/users/${rootId}`, root, { disabled: true })).status, 409, "the last admin cannot be disabled");
    assert.equal((await call("POST", "/api/tokens", "boot", { name: "x" })).status, 401, "bootstrap is gone once users exist");
  } finally { await admin.close(); }
});

test("admin: bootstrap -> users -> login -> role checks; approver is the principal; new routes", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "boot-token");
  const call = async (method: string, path: string, tok: string | null, body?: unknown) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  try {
    assert.equal((await call("GET", "/api/me", "boot-token")).json.bootstrap, true);
    assert.equal((await call("POST", "/api/users", "boot-token", { name: "root", role: "admin", password: "correct horse battery" })).status, 201);
    assert.equal((await call("GET", "/api/me", "boot-token")).status, 401, "the bootstrap token stops working once a user exists");
    assert.equal((await call("POST", "/api/login", null, { name: "root", password: "wrong password!!" })).status, 401);
    const root = (await call("POST", "/api/login", null, { name: "root", password: "correct horse battery" })).json.token as string;
    assert.match(root, /^hf_/);
    for (const [name, role] of [["vee", "viewer"], ["ana", "analyst"], ["apu", "approver"]]) assert.equal((await call("POST", "/api/users", root, { name, role, password: "correct horse battery" })).status, 201);
    const tok = async (n: string) => (await call("POST", "/api/login", null, { name: n, password: "correct horse battery" })).json.token as string;
    const [vee, ana, apu] = [await tok("vee"), await tok("ana"), await tok("apu")];
    assert.deepEqual((await call("GET", "/api/me", ana)).json, { name: "ana", role: "analyst", permissions: ["read", "tokens.self", "cases.write", "runs.replay", "workflows.write"], bootstrap: false });

    const hook = (await call("POST", "/api/hooks", root, { name: "h", auth: "none" })).json;
    const wf = { id: "w", name: "w", separation_of_duties: true, trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "ok?" }] };
    assert.equal((await call("POST", "/api/workflows", vee, wf)).status, 403, "viewer cannot write workflows");
    assert.equal((await call("POST", "/api/workflows", ana, wf)).status, 201);
    await call("POST", `/api/hooks/${hook.id}/test`, root, { body: { a: 1 } });
    await app.engine.idle();
    const apr = (await call("GET", "/api/approvals", vee)).json[0].id as string;
    assert.equal((await call("POST", `/api/approvals/${apr}`, ana, { decision: "approved", by: "apu" })).status, 403, "analysts cannot approve, whatever `by` says");
    const self = await call("POST", `/api/approvals/${apr}`, root, { decision: "approved" });
    assert.equal(self.status, 200, "root neither triggered (test route) nor edited the workflow");
    assert.equal((app.db.prepare("SELECT decided_by FROM approvals WHERE id=?").get(apr) as { decided_by: string }).decided_by, "root");

    assert.deepEqual(Object.keys((await call("GET", "/api/packs", vee)).json).sort(), ["errors", "packs"]);
    assert.equal((await call("POST", "/api/packs/reload", ana)).status, 403);
    assert.deepEqual(Object.keys((await call("GET", "/api/queue", vee)).json).sort(), ["active", "backlog", "oldest_queued_ms", "queued", "saturated", "waiting_timer"]);
    const ev = (app.db.prepare("SELECT id FROM events").get() as { id: string }).id;
    const dry = await call("POST", "/api/workflows/dry-run", ana, { workflow_id: "w", event_id: ev });
    assert.equal(dry.status, 200);
    assert.deepEqual(dry.json.steps.map((s: { status: string }) => s.status), ["would_wait"]);
    assert.equal((await call("GET", "/api/dead-letters", vee)).status, 200);
    assert.equal((await call("POST", "/api/logout", apu)).status, 200);
    assert.equal((await call("GET", "/api/me", apu)).status, 401, "a logged-out session is dead immediately");
    const actors = (app.db.prepare("SELECT DISTINCT actor FROM audit").all() as { actor: string }[]).map((r) => r.actor);
    assert.ok(actors.includes("user:ana") && actors.includes("human:root"), actors.join());
  } finally { await admin.close(); }
});
