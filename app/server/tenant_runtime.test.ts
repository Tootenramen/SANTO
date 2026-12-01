// PAR-10 wiring: ingress and admin dispatch through TenantHost. Real apps, real listeners, nothing shared between tenants.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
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

test("tenant runtime: a tenant provisioned by the CLI while the runtime is up is served, and ticked, without a restart", async () => {
  const root = tmp();
  const mk = (dataDir: string) => createApp({ dataDir, allowPrivate: true });
  const defaultApp = mk(root);
  const ticked: string[] = [], hosts: string[] = [];
  const rt = makeTenantRuntime({
    dataDir: root, ingressBase: "http://127.0.0.1:1", defaultApp,
    create: (dir) => { const app = mk(dir); const tick = app.tick; app.tick = () => { ticked.push(dir); return tick(); }; return app; },
    makeAdmin: (app, token, _dir, base) => makeAdmin(app, token, hosts, { ingress_base: base }), defaultAdmin: makeAdmin(defaultApp, "default-token", hosts),
  });
  assert.equal(rt.loadAll(), 0);
  const ing = await listen(rt.ingress), adm = await listen(rt.admin);
  hosts.push(`127.0.0.1:${adm.port}`);
  try {
    assert.equal((await fetch(`${adm.url}/t/late/api/hooks`, { headers: { authorization: "Bearer x" } })).status, 404, "unknown before it is provisioned");
    // The operator's own command, as a second process, as it is run beside a live server.
    execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "..", "scripts", "tenant.ts"), "provision", "late", "--data", root], { stdio: "pipe" });
    const tok = readFileSync(join(root, "tenants", "late", "api.token"), "utf8").trim();
    const made = await fetch(`${adm.url}/t/late/api/hooks`, { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: JSON.stringify({ name: "edr", auth: "none" }) });
    const hook = (await made.json()) as { id: string };
    assert.equal(made.ok, true, JSON.stringify(hook));
    assert.equal((await fetch(`${ing.url}/t/late/hook/${hook.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 202);
    assert.equal((rt.host.get("late")!.app.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, 1);
    rt.tick();
    assert.deepEqual(ticked, [join(root, "tenants", "late")], "its waits and schedules run from the next beat");
  } finally { await ing.close(); await adm.close(); }
});

// The server keeps each tenant's app in memory. Offboarding is a second process, so the server has to notice by itself, or
// the old tenant's token, data, key and schedules live on under the id, also after someone else is given that id.
for (const [name, seenGap] of [["removed, then provisioned again", true], ["replaced between two requests", false]] as const) {
  test(`tenant runtime: a tenant ${name} while the runtime is up is not served or ticked from the old app`, async () => {
    const root = tmp();
    const mk = (dataDir: string) => createApp({ dataDir, allowPrivate: true });
    const defaultApp = mk(root);
    const ticked: string[] = [], hosts: string[] = [];
    const rt = makeTenantRuntime({
      dataDir: root, ingressBase: "http://127.0.0.1:1", defaultApp,
      create: (dir) => { const app = mk(dir); const tick = app.tick; app.tick = () => { ticked.push(dir); return tick(); }; return app; },
      makeAdmin: (app, token, _dir, base) => makeAdmin(app, token, hosts, { ingress_base: base }), defaultAdmin: makeAdmin(defaultApp, "default-token", hosts),
    });
    const dir = rt.host.provision("acme"); rt.host.provision("globex");
    assert.equal(rt.loadAll(), 2);
    const hook = rt.host.get("acme")!.app.createHook({ name: "old", auth: "none" });
    const ing = await listen(rt.ingress), adm = await listen(rt.admin);
    hosts.push(`127.0.0.1:${adm.port}`);
    try {
      const old = readFileSync(join(dir, "api.token"), "utf8").trim();
      const get = async (tok: string) => (await fetch(`${adm.url}/t/acme/api/hooks`, { headers: { authorization: `Bearer ${tok}` } })).status;
      const send = async () => (await fetch(`${ing.url}/t/acme/hook/${hook.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status;
      assert.deepEqual([await get(old), await send()], [200, 202]);
      if (seenGap) {
        // What offboarding removes first (the database may stay: on Windows an open one cannot be deleted).
        for (const f of [".tenant", "api.token"]) rmSync(join(dir, f));
        ticked.length = 0;
        rt.tick();
        assert.deepEqual(ticked, [join(root, "tenants", "globex")], "a removed tenant's schedules stop; others go on");
        assert.deepEqual([await get(old), await send()], [404, 404]);
        // While files are left the id cannot be provisioned (security, tenancy.ts). The marker can still come back by hand.
        assert.throws(() => rt.host.provision("acme"), (e: unknown) => (e as { code?: string }).code === "leftover");
        writeFileSync(join(dir, ".tenant"), "{}");
      }
      writeFileSync(join(dir, "api.token"), "f".repeat(48));
      assert.deepEqual([await get(old), await get("f".repeat(48)), await send()], [404, 404, 404], "neither token: the app in memory is the old tenant's");
      ticked.length = 0;
      rt.tick();
      assert.deepEqual(ticked, [join(root, "tenants", "globex")]);
      writeFileSync(join(dir, "api.token"), old);
      assert.equal(await get(old), 404, "once seen as replaced it stays out until a restart");
      assert.equal((await fetch(`${adm.url}/t/globex/api/hooks`, { headers: { authorization: `Bearer ${readFileSync(join(root, "tenants", "globex", "api.token"), "utf8").trim()}` } })).status, 200);
    } finally { await ing.close(); await adm.close(); }
  });
}

test("tenant runtime: once a tenant is seen to be removed, nothing more of it is sent: not its queued runs, not the next step of one under way", async () => {
  const seen: string[] = [], held: import("node:http").ServerResponse[] = [];
  const mock = await listen((req, res) => { seen.push(req.url!); held.push(res); });
  const root = tmp();
  const mk = (dataDir: string) => createApp({ dataDir, allowPrivate: true, maxConcurrent: 1 });
  const defaultApp = mk(root);
  const rt = makeTenantRuntime({
    dataDir: root, ingressBase: "http://127.0.0.1:1", defaultApp, create: mk,
    makeAdmin: (app, token) => makeAdmin(app, token, []), defaultAdmin: makeAdmin(defaultApp, "default-token", []),
  });
  const dir = rt.host.provision("acme");
  rt.loadAll();
  const app = rt.host.get("acme")!.app;
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "one", type: "http", method: "GET", url: `${mock.url}/one` }, { id: "two", type: "http", method: "GET", url: `${mock.url}/two` },
    ] }).errors, []);
    for (let i = 0; i < 3; i++) app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(`{"i":${i}}`), authReason: "t", source: "t" });
    for (let i = 0; i < 400 && !held.length; i++) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(seen, ["/one"]);
    rmSync(join(dir, ".tenant"));
    rt.tick();
    held.shift()!.end("{}");
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(seen, ["/one"]);
    // Nothing is thrown away: the runs are still there for a restart, should the tenant turn out to be wanted.
    assert.deepEqual(app.db.prepare("SELECT status, cursor FROM runs ORDER BY rowid").all().map((r) => Object.values(r as object)), [["running", 1], ["queued", 0], ["queued", 0]]);
  } finally { await mock.close(); }
});
