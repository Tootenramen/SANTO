// PAR-10 wiring: ingress and admin dispatch through TenantHost. Real apps, real listeners, nothing shared between tenants.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "./app.ts";
import { makeAdmin } from "./http/admin.ts";
import { makeTenantRuntime } from "./tenant_runtime.ts";
import { listen, tmp } from "../tests/helpers.ts";

test("tenant runtime: /t/<id> reaches that tenant only; default stays default; unknown is the one 404", async () => {
  const root = tmp();
  const mk = (dataDir: string) => createApp({ dataDir, allowPrivate: true });
  const defaultApp = mk(root);
  const hosts: string[] = [];
  const rt = makeTenantRuntime({
    dataDir: root, ingressBase: "http://127.0.0.1:1", defaultApp, create: mk,
    makeAdmin: (app, token, _dir, base) => makeAdmin(app, token, hosts, { ingress_base: base }),
    defaultAdmin: makeAdmin(defaultApp, "default-token", hosts),
  });
  rt.host.provision("acme"); rt.host.provision("globex");
  assert.equal(rt.loadAll(), 2);
  const acme = rt.host.get("acme")!.app, globex = rt.host.get("globex")!.app;
  const hk = acme.createHook({ name: "edr", auth: "none" });
  const ing = await listen(rt.ingress), adm = await listen(rt.admin);
  hosts.push(`127.0.0.1:${adm.port}`);
  try {
    const send = (path: string) => fetch(`${ing.url}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ a: 1 }) });
    const ev = (a: typeof acme) => (a.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
    assert.equal((await send(`/t/acme/hook/${hk.id}`)).status, 202);
    assert.deepEqual([ev(acme), ev(globex), ev(defaultApp)], [1, 0, 0]);
    // the same hook id under another tenant, the default, an unprovisioned tenant, a traversal: all one answer
    const miss = await Promise.all([`/t/globex/hook/${hk.id}`, `/hook/${hk.id}`, `/t/nobody/hook/${hk.id}`, `/t/acme/../globex/hook/${hk.id}`, `/t/acme%2fx/hook/${hk.id}`].map(async (p) => { const r = await send(p); return [r.status, await r.text()]; }));
    for (const m of miss) assert.deepEqual(m, miss[0]);
    assert.equal(miss[0]![0], 404);
    assert.deepEqual([ev(acme), ev(globex), ev(defaultApp)], [1, 0, 0]);

    // admin: each tenant's own token opens that tenant only
    const tokA = readFileSync(join(root, "tenants", "acme", "api.token"), "utf8").trim();
    const tokG = readFileSync(join(root, "tenants", "globex", "api.token"), "utf8").trim();
    assert.notEqual(tokA, tokG);
    const get = (path: string, tok: string) => fetch(`${adm.url}${path}`, { headers: { authorization: `Bearer ${tok}` } });
    assert.equal((await get("/t/acme/api/hooks", tokA)).status, 200);
    assert.equal((await get("/t/globex/api/hooks", tokA)).status, 401, "a tenant's token is not valid in another tenant");
    assert.equal((await get("/api/hooks", tokA)).status, 401, "nor on the default app");
    assert.equal((await get("/api/hooks", "default-token")).status, 200);
    assert.equal((await get("/t/nobody/api/hooks", tokA)).status, 404);
    const hooksA = (await (await get("/t/acme/api/hooks", tokA)).json()) as { id: string }[] | { hooks: { id: string }[] };
    assert.match(JSON.stringify(hooksA), new RegExp(hk.id));
    assert.doesNotMatch(JSON.stringify(await (await get("/t/globex/api/hooks", tokG)).json()), new RegExp(hk.id));
    // each tenant's admin names its OWN ingress base, so a hook URL built from it cannot point at the default install
    for (const [id, tok] of [["acme", tokA], ["globex", tokG]]) assert.equal(((await (await get(`/t/${id}/api/info`, tok!)).json()) as { ingress_base: string }).ingress_base, `http://127.0.0.1:1/t/${id}`);
    rt.tick(); // does not throw, ticks every loaded tenant
  } finally { await ing.close(); await adm.close(); }
});
