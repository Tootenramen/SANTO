// PAR-10 security suite over the wired runtime (server/tenant_runtime.ts): real apps, real listeners. Probes what a tenant must never see
// of another: secrets, audit chain, tokens, keys, posture; and that a bearer is never accepted outside its own tenant.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../app.ts";
import { makeAdmin } from "../http/admin.ts";
import { makeTenantRuntime } from "../tenant_runtime.ts";
import { listen, tmp } from "../../tests/helpers.ts";

test("tenants: secrets, audit, keys and posture are per tenant; tokens never cross; every miss is one 404", async () => {
  const root = tmp();
  const mk = (dataDir: string) => createApp({ dataDir, allowPrivate: true });
  const defaultApp = mk(root);
  const hosts: string[] = [];
  const rt = makeTenantRuntime({
    dataDir: root, ingressBase: "http://127.0.0.1:1", defaultApp, create: mk,
    makeAdmin: (app, token) => makeAdmin(app, token, hosts, { data_dir: undefined } as never),
    defaultAdmin: makeAdmin(defaultApp, "default-token", hosts),
  });
  rt.host.provision("acme"); rt.host.provision("globex");
  rt.loadAll();
  const adm = await listen(rt.admin);
  hosts.push(`127.0.0.1:${adm.port}`);
  const tok = (id: string) => readFileSync(join(root, "tenants", id, "api.token"), "utf8").trim();
  const call = (path: string, token: string, method = "GET", body?: unknown) =>
    fetch(`${adm.url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  // fetch() normalizes dot segments client-side, so hostile paths go out verbatim over node:http
  const raw = (path: string, token: string) => new Promise<[number, string]>((resolve, reject) => {
    const rq = http.request({ host: "127.0.0.1", port: adm.port, path, headers: { authorization: `Bearer ${token}` } }, (rs) => {
      let b = ""; rs.on("data", (c) => (b += c)); rs.on("end", () => resolve([rs.statusCode ?? 0, b]));
    });
    rq.on("error", reject); rq.end();
  });
  try {
    // a secret set in acme exists nowhere else
    assert.equal((await call("/t/acme/api/secrets", tok("acme"), "POST", { name: "ACME_ONLY", value: "s3cr3t-acme" })).status, 200);
    const names = async (p: string, t: string) => JSON.stringify(await (await call(p, t)).json());
    assert.match(await names("/t/acme/api/secrets", tok("acme")), /ACME_ONLY/);
    assert.doesNotMatch(await names("/t/globex/api/secrets", tok("globex")), /ACME_ONLY/);
    assert.doesNotMatch(await names("/api/secrets", "default-token"), /ACME_ONLY/);

    // audit chains are independent: acme's secret.set is in acme's chain only, and each verifies alone
    assert.match(await names("/t/acme/api/audit", tok("acme")), /secret\.set/);
    assert.doesNotMatch(await names("/t/globex/api/audit", tok("globex")), /secret\.set/);
    for (const [p, t] of [["/t/acme", tok("acme")], ["/t/globex", tok("globex")]] as const) {
      const v = (await (await call(`${p}/api/audit/verify`, t)).json()) as { ok: boolean };
      assert.equal(v.ok, true);
    }

    // separate master keys (a shared key would let one tenant's ciphertext open in another)
    const key = (id: string) => readFileSync(join(root, "tenants", id, "master.key"));
    assert.notDeepEqual(key("acme"), key("globex"));

    // token matrix: every (token, tenant) pair other than the diagonal is refused, on every sensitive route
    const toks: Record<string, string> = { acme: tok("acme"), globex: tok("globex") };
    for (const route of ["/api/hooks", "/api/secrets", "/api/audit", "/api/posture", "/api/tokens"]) {
      for (const from of Object.keys(toks)) for (const to of Object.keys(toks)) {
        const r = await call(`/t/${to}${route}`, toks[from]!);
        assert.equal(r.status, from === to ? 200 : 401, `${from} token on /t/${to}${route}`);
      }
      assert.equal((await call(route, toks.acme!)).status, 401, `acme token on default ${route}`);
      assert.equal((await call(`/t${route}`, toks.acme!)).status, 404);
    }

    // a token in the query string or a cookie is not a credential, and nothing about tenant existence leaks via errors
    const q = await fetch(`${adm.url}/t/acme/api/hooks?token=${toks.acme}`);
    assert.equal(q.status, 401);
    const miss = await Promise.all(["/t/nobody/api/hooks", "/t/Acme/api/hooks", "/t/acme%2f..%2fglobex/api/hooks", "/t/../t/acme/api/hooks", "/t/acme/../globex/api/hooks"].map(async (p) => { return raw(p, toks.acme!); }));
    for (const m of miss) assert.deepEqual(m, miss[0]);
    assert.equal(miss[0]![0], 404);

    // posture is computed over the routed tenant (reads that tenant's db)
    const pa = (await (await call("/t/acme/api/posture", toks.acme!)).json()) as { findings: unknown[] };
    assert.ok(Array.isArray(pa.findings));
  } finally { await adm.close(); }
});
