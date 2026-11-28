// SANTO-CELIA-4: the local, authenticated HTTP surface. Unauthenticated = 401; no policy = deny everything; decisions are chained.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../../tests/helpers.ts";
import { makeAdmin } from "../../http/admin.ts";
import { POLICY } from "./fixtures.ts";

async function boot(policy?: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "celia-http-"));
  if (policy !== undefined) writeFileSync(join(dir, "celia_policy.json"), typeof policy === "string" ? policy : JSON.stringify(policy));
  const app = makeApp({ dbPath: ":memory:", dataDir: dir });
  let hosts: string[] = [];
  const s = await listen((rq, rs) => { makeAdmin(app, "boot-token-000000000000", hosts, { data_dir: dir })(rq, rs).catch(() => { rs.writeHead(500); rs.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  const h = { authorization: "Bearer boot-token-000000000000", "content-type": "application/json" };
  return { s, h, dir };
}
const q = (o = {}) => ({ id: "r1", proposer: { id: "ana", kind: "agent" }, executor: { id: "otto", kind: "agent" }, action: "case.read", resource: "cases/1", ...o });

test("celia http: unauthenticated is refused; authenticated decide answers and names the rule; verify reports the chain", async () => {
  const { s, h, dir } = await boot(POLICY);
  try {
    const no = await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(q()) });
    assert.equal(no.status, 401);
    const nov = await fetch(`${s.url}/api/celia/audit/verify`);
    assert.equal(nov.status, 401);
    const ok = await (await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: h, body: JSON.stringify(q()) })).json() as Record<string, unknown>;
    assert.deepEqual([ok.decision, ok.rule], ["allow", "r.read"]);
    const dn = await (await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: h, body: JSON.stringify(q({ action: "case.delete" })) })).json() as Record<string, unknown>;
    assert.deepEqual([dn.decision, dn.rule], ["deny", "default.deny"]);
    let v = await (await fetch(`${s.url}/api/celia/audit/verify`, { headers: h })).json() as Record<string, unknown>;
    assert.deepEqual([v.ok, v.count], [true, 2]);
    const f = join(dir, "celia_audit.jsonl");
    writeFileSync(f, readFileSync(f, "utf8").replace("default.deny", "r.read"));
    v = await (await fetch(`${s.url}/api/celia/audit/verify`, { headers: h })).json() as Record<string, unknown>;
    assert.deepEqual([v.ok, v.brokenAtLine], [false, 2]);
  } finally { await s.close(); }
});

test("celia http: no policy file, or an unreadable one, denies everything (fail closed)", async () => {
  for (const pol of [undefined, "{not json", { version: 99 }]) {
    const { s, h } = await boot(pol);
    try {
      const d = await (await fetch(`${s.url}/api/celia/decide`, { method: "POST", headers: h, body: JSON.stringify(q()) })).json() as Record<string, unknown>;
      assert.deepEqual([d.decision, d.rule], ["deny", "policy.invalid"], String(pol));
    } finally { await s.close(); }
  }
});
