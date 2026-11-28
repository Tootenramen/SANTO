// Break-glass over HTTP (security's Auth.breakGlass, IDEAS #3): a signed-in approver takes a short, reasoned elevation;
// /api/me shows it (the console's "elevated until" banner); it can be ended early; API tokens and thin reasons are refused.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

test("break-glass routes: 201 with a reason, visible on /api/me, ended by DELETE; API tokens 403, short reasons 422", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "boot");
  const call = async (method: string, path: string, token: string | null, body?: unknown) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as any };
  };
  try {
    await call("POST", "/api/users", "boot", { name: "root", role: "admin", password: "correct horse battery" });
    const root = (await call("POST", "/api/login", null, { name: "root", password: "correct horse battery" })).json.token;
    await call("POST", "/api/users", root, { name: "pat", role: "approver", password: "correct horse battery" });
    const pat = (await call("POST", "/api/login", null, { name: "pat", password: "correct horse battery" })).json.token;
    assert.equal((await call("POST", "/api/break-glass", pat, { reason: "short" })).status, 422);
    const g = await call("POST", "/api/break-glass", pat, { reason: "INC-4711 ransomware on file servers, admin on call unreachable", ttl_ms: 600_000 });
    assert.equal(g.status, 201, JSON.stringify(g.json));
    const me = (await call("GET", "/api/me", g.json.token)).json;
    assert.match(me.break_glass.reason, /INC-4711/);
    assert.equal(typeof me.break_glass.expires_at, "number");
    assert.equal((await call("GET", "/api/me", pat)).json.break_glass, undefined, "the normal session is not elevated");
    // An action taken while elevated is tagged in the audit; the same action by a normal session is not.
    assert.equal((await call("POST", "/api/hooks", g.json.token, { name: "emergency" })).status, 201);
    const tagged = app.db.prepare("SELECT data_json FROM audit WHERE action='hook.created' ORDER BY seq DESC LIMIT 1").get() as { data_json: string };
    assert.equal(JSON.parse(tagged.data_json).elevated, true);
    assert.equal(app.audit.verify().ok, true, "tagged rows are hashed as stored");
    const tid = String(g.json.token).split("_")[1];
    assert.equal((await call("DELETE", `/api/break-glass/${tid}`, pat)).status, 200);
    assert.equal((await call("GET", "/api/me", g.json.token)).status, 401, "ended at once");
    const api = (await call("POST", "/api/tokens", pat, { name: "ci", scopes: ["read"] })).json.token;
    assert.equal((await call("POST", "/api/break-glass", api, { reason: "INC-4711 ransomware on file servers" })).status, 403);
  } finally { await admin.close(); }
});
