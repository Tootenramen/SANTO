// CELIA grants over HTTP (core): only an interactive human session issues or revokes; grants survive a restart; every step is on the chain.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../../tests/helpers.ts";
import { makeAdmin } from "../../http/admin.ts";
import { POLICY } from "./fixtures.ts";

const PW = "correct horse battery";
async function boot(dir: string) {
  const app = makeApp({ dbPath: ":memory:", dataDir: dir });
  let hosts: string[] = [];
  const s = await listen((rq, rs) => { makeAdmin(app, "boot-token-000000000000", hosts, { data_dir: dir })(rq, rs).catch(() => { rs.writeHead(500); rs.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  return s;
}
const H = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
const J = async (r: Response) => ({ status: r.status, j: (await r.json()) as Record<string, any> });
const body = { proposer: "ana", executor: "otto", action: "host.isolate", resource: "hosts/web-1", ttl_ms: 60_000 };
const dq = (grantId?: string) => ({ id: "r1", proposer: { id: "ana", kind: "agent" }, executor: { id: "otto", kind: "agent" }, action: "host.isolate", resource: "hosts/web-1", ...(grantId ? { grantId } : {}) });

test("celia grants: session issues, bootstrap/api refused, revoke bites, restart remembers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "celia-grants-"));
  writeFileSync(join(dir, "celia_policy.json"), JSON.stringify(POLICY));
  let s = await boot(dir);
  try {
    // bootstrap token is not a human
    assert.equal((await J(await fetch(`${s.url}/api/celia/grants`, { method: "POST", headers: H("boot-token-000000000000"), body: JSON.stringify(body) }))).status, 403);
    await fetch(`${s.url}/api/users`, { method: "POST", headers: H("boot-token-000000000000"), body: JSON.stringify({ name: "maria", role: "admin", password: PW }) });
    const sess = ((await (await fetch(`${s.url}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "maria", password: PW }) })).json()) as { token: string }).token;
    // an API token minted by that same admin is not a human session either
    const api = ((await (await fetch(`${s.url}/api/tokens`, { method: "POST", headers: H(sess), body: JSON.stringify({ name: "ci" }) })).json()) as { token: string }).token;
    assert.equal((await J(await fetch(`${s.url}/api/celia/grants`, { method: "POST", headers: H(api), body: JSON.stringify(body) }))).status, 403);
    // validation
    for (const bad of [{ ...body, ttl_ms: 999 }, { ...body, ttl_ms: 3_600_001 }, { ...body, action: "" }, { ...body, max_uses: 0 }]) {
      assert.equal((await J(await fetch(`${s.url}/api/celia/grants`, { method: "POST", headers: H(sess), body: JSON.stringify(bad) }))).status, 422);
    }
    // no grant: confirm rule does not allow
    const none = await J(await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: H(sess), body: JSON.stringify(dq()) }));
    assert.notEqual(none.j.decision, "allow");
    // issue as the signed-in human; approver is her, not the request body
    const g = await J(await fetch(`${s.url}/api/celia/grants`, { method: "POST", headers: H(sess), body: JSON.stringify({ ...body, max_uses: 2, approver: { id: "evil", kind: "human" } }) }));
    assert.equal(g.status, 201);
    assert.deepEqual(g.j.approver, { id: "maria", kind: "human" });
    const ok = await J(await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: H(sess), body: JSON.stringify(dq(g.j.id)) }));
    assert.equal(ok.j.decision, "allow");
    // restart (fresh app, no users: bootstrap token again): one use was spent, one is left, then replay is refused
    // (a second restart below proves the count is rebuilt from the chain, not held in memory)
    await s.close(); s = await boot(dir);
    const B = H("boot-token-000000000000");
    assert.equal((await J(await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: B, body: JSON.stringify(dq(g.j.id)) }))).j.decision, "allow");
    assert.equal((await J(await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: B, body: JSON.stringify({ ...dq(g.j.id), id: "r3" }) }))).j.rule, "grant.used");
    // revoking needs a human session too; the bootstrap token is refused
    assert.equal((await J(await fetch(`${s.url}/api/celia/grants/${g.j.id}/revoke`, { method: "POST", headers: B, body: "{}" }))).status, 403);
    await fetch(`${s.url}/api/users`, { method: "POST", headers: B, body: JSON.stringify({ name: "maria", role: "admin", password: PW }) });
    const sess2 = ((await (await fetch(`${s.url}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "maria", password: PW }) })).json()) as { token: string }).token;
    assert.equal((await J(await fetch(`${s.url}/api/celia/grants/gr_0000000000000000/revoke`, { method: "POST", headers: H(sess2), body: "{}" }))).status, 404);
    assert.equal((await J(await fetch(`${s.url}/api/celia/grants/${g.j.id}/revoke`, { method: "POST", headers: H(sess2), body: "{}" }))).status, 200);
    assert.equal((await J(await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: H(sess2), body: JSON.stringify(dq(g.j.id)) }))).j.rule, "grant.revoked");
    // and a restart forgets nothing: still revoked, chain intact
    await s.close(); s = await boot(dir);
    assert.equal((await J(await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: B, body: JSON.stringify(dq(g.j.id)) }))).j.rule, "grant.revoked");
    const v = (await J(await fetch(`${s.url}/api/celia/audit/verify`, { headers: B }))).j;
    assert.equal(v.ok, true);
  } finally { await s.close(); }
});
