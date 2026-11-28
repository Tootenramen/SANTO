// SANTO-EXP-2/EXP-4 core dependencies: CELIA read views (decisions, grants, lint) and the on-call handoff note.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../tests/helpers.ts";
import { makeAdmin } from "./admin.ts";
import { POLICY } from "../security/celia/fixtures.ts";

const T = "boot-token-000000000000", PW = "correct horse battery";
const H = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });

test("celia read views + handoff note", async () => {
  const dir = mkdtempSync(join(tmpdir(), "celia-read-"));
  writeFileSync(join(dir, "celia_policy.json"), JSON.stringify(POLICY));
  const app = makeApp({ dbPath: ":memory:", dataDir: dir });
  let hosts: string[] = [];
  const s = await listen((rq, rs) => { makeAdmin(app, T, hosts, { data_dir: dir })(rq, rs).catch(() => { rs.writeHead(500); rs.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  const get = async (p: string, t = T) => { const r = await fetch(s.url + p, { headers: H(t) }); return { status: r.status, j: (await r.json()) as any }; };
  try {
    assert.equal((await fetch(`${s.url}/api/celia/decisions`)).status, 401);
    await fetch(`${s.url}/api/users`, { method: "POST", headers: H(T), body: JSON.stringify({ name: "maria", role: "admin", password: PW }) });
    const sess = ((await (await fetch(`${s.url}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "maria", password: PW }) })).json()) as { token: string }).token;
    assert.deepEqual((await get("/api/celia/decisions", sess)).j, []);
    assert.deepEqual((await get("/api/celia/grants", sess)).j, []);
    await fetch(`${s.url}/api/ana/request`, { method: "POST", headers: H(sess), body: JSON.stringify({ action: "case.delete", resource: "cases/1" }) });
    await fetch(`${s.url}/api/ana/request`, { method: "POST", headers: H(sess), body: JSON.stringify({ action: "case.read", resource: "cases/1" }) });
    const d = (await get("/api/celia/decisions?limit=1", sess)).j;
    assert.equal(d.length, 1);
    assert.deepEqual([d[0].proposer, d[0].action, d[0].decision], ["ana", "case.read", "allow"]); // newest first
    assert.equal((await get("/api/celia/decisions", sess)).j.length, 2);
    const g = await (await fetch(`${s.url}/api/celia/grants`, { method: "POST", headers: H(sess), body: JSON.stringify({ proposer: "ana", executor: "otto", action: "host.isolate", resource: "hosts/web-1", ttl_ms: 60000 }) })).json() as any;
    const l = (await get("/api/celia/grants", sess)).j;
    assert.deepEqual([l.length, l[0].id, l[0].status, l[0].uses, l[0].approver], [1, g.id, "active", 0, "maria"]);
    await fetch(`${s.url}/api/celia/grants/${g.id}/revoke`, { method: "POST", headers: H(sess), body: "{}" });
    assert.equal((await get("/api/celia/grants", sess)).j[0].status, "revoked");
    assert.ok(Array.isArray((await get("/api/celia/lint", sess)).j));
    // handoff: humans only, both ways
    const api = ((await (await fetch(`${s.url}/api/tokens`, { method: "POST", headers: H(sess), body: JSON.stringify({ name: "ci" }) })).json()) as { token: string }).token;
    assert.equal((await get("/api/handoff", api)).status, 403);
    assert.equal((await fetch(`${s.url}/api/handoff`, { method: "PUT", headers: H(api), body: JSON.stringify({ text: "x" }) })).status, 403);
    assert.deepEqual((await get("/api/handoff", sess)).j, { text: "", by: null, at: null });
    const put = (b: unknown) => fetch(`${s.url}/api/handoff`, { method: "PUT", headers: H(sess), body: JSON.stringify(b) });
    assert.equal((await put({ text: "x".repeat(4001) })).status, 422);
    assert.equal((await put({ text: 5 })).status, 422);
    assert.equal((await put({ text: "<b>db lag, watch case 12</b>" })).status, 200);
    const n = (await get("/api/handoff", sess)).j;
    assert.deepEqual([n.text, n.by], ["<b>db lag, watch case 12</b>", "maria"]);
    assert.ok(app.audit.verify().ok);
  } finally { await s.close(); }
});

test("celia read views: no data dir means empty lists and a missing-policy finding", async () => {
  const app = makeApp({ dbPath: ":memory:" });
  let hosts: string[] = [];
  const s = await listen((rq, rs) => { makeAdmin(app, T, hosts, {})(rq, rs).catch(() => { rs.writeHead(500); rs.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  try {
    const j = async (p: string) => (await (await fetch(s.url + p, { headers: H(T) })).json()) as any;
    assert.deepEqual([await j("/api/celia/decisions"), await j("/api/celia/grants")], [[], []]);
    assert.equal((await j("/api/celia/lint"))[0].id, "policy.missing");
  } finally { await s.close(); }
});
