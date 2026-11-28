// Cross-site requests to the loopback admin (security lane). A web page the operator visits can send "simple" requests (text/plain,
// form, no custom headers: no CORS preflight) to http://127.0.0.1:<admin>. The Host check passes, so the admin must refuse requests
// whose Origin is foreign and request bodies that are not application/json. Found 2026-10-27: such a page could lock every login.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

test("admin: a cross-site page cannot drive /api/login (no lockout) or any mutating route", async () => {
  const app = makeApp({ dbPath: ":memory:" });
  const s = await startAdmin(app, "boot-token-000000000000");
  const h = { authorization: "Bearer boot-token-000000000000", "content-type": "application/json" };
  try {
    const mk = await fetch(`${s.url}/api/users`, { method: "POST", headers: h, body: JSON.stringify({ name: "root", role: "admin", password: "correct horse battery" }) });
    assert.equal(mk.status, 201);
    // What a hostile page can send without a preflight: text/plain or form bodies, with its own Origin.
    const evil = [
      { "content-type": "text/plain", origin: "https://evil.example" },
      { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" },
      { "content-type": "text/plain" }, // some browsers omit Origin on simple POSTs: the content type alone must refuse it
      { "content-type": "application/json", origin: "https://evil.example" },
    ];
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${s.url}/api/login`, { method: "POST", headers: evil[i % evil.length]!, body: JSON.stringify({ name: "root", password: "wrong password!!" }) });
      assert.ok(r.status === 403 || r.status === 415, `cross-site login attempt ${i} got ${r.status}`);
    }
    const ok = await fetch(`${s.url}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "root", password: "correct horse battery" }) });
    assert.equal(ok.status, 200, "the operator can still log in: the hostile page caused no lockout");
    const same = await fetch(`${s.url}/api/login`, { method: "POST", headers: { "content-type": "application/json", origin: s.url }, body: JSON.stringify({ name: "root", password: "correct horse battery" }) });
    assert.equal(same.status, 200, "the console's own origin is accepted");
  } finally { await s.close(); }
});
