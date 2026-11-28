// SANTO-CORE-1: POST /api/ana/request. A write action without a grant is denied and audited; ANA cannot pick its own identity.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../tests/helpers.ts";
import { makeAdmin } from "./admin.ts";
import { POLICY } from "../security/celia/fixtures.ts";

test("ana gate: write without a grant is not allowed and is audited; read is allowed; identity cannot be spoofed; no auth = 401", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ana-http-"));
  writeFileSync(join(dir, "celia_policy.json"), JSON.stringify(POLICY));
  const app = makeApp({ dbPath: ":memory:", dataDir: dir });
  let hosts: string[] = [];
  const s = await listen((rq, rs) => { makeAdmin(app, "boot-token-000000000000", hosts, { data_dir: dir })(rq, rs).catch(() => { rs.writeHead(500); rs.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  const h = { authorization: "Bearer boot-token-000000000000", "content-type": "application/json" };
  const post = async (b: unknown, hh: Record<string, string> = h) => { const r = await fetch(`${s.url}/api/ana/request`, { method: "POST", headers: hh, body: JSON.stringify(b) }); return { status: r.status, j: (await r.json()) as Record<string, any> }; };
  try {
    assert.equal((await post({ action: "case.read", resource: "cases/1" }, { "content-type": "application/json" })).status, 401);
    const w = await post({ action: "host.isolate", resource: "hosts/web-1" });
    assert.notEqual(w.j.decision, "allow");
    assert.equal(w.j.executed, false);
    const del = await post({ action: "case.delete", resource: "cases/1" });
    assert.deepEqual([del.j.decision, del.j.rule], ["deny", "default.deny"]);
    assert.equal((await post({ action: "case.read", resource: "cases/1" })).j.decision, "allow");
    const sp = await post({ action: "host.isolate", resource: "hosts/web-1", proposer: { id: "root", kind: "human" }, executor: { id: "ana", kind: "agent" } });
    assert.notEqual(sp.j.decision, "allow");
    const bad = await post({ action: "x y", resource: "../etc" });
    assert.equal(bad.j.decision, "deny");
    const lines = readFileSync(join(dir, "celia_audit.jsonl"), "utf8").trim().split("\n");
    assert.equal(lines.length, 5);
    assert.ok(lines.every((l) => l.includes('"ana"')), "every decision records ana as proposer");
    const v = await (await fetch(`${s.url}/api/celia/audit/verify`, { headers: h })).json() as Record<string, unknown>;
    assert.deepEqual([v.ok, v.count], [true, 5]);
  } finally { await s.close(); }
});
