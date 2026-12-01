import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkTenantId, splitTenantPath, tenantDir, TenantHost, TenantError, NOT_FOUND, KEY_FILES } from "./tenancy.ts";
import { createApp } from "../app.ts";
import { listen, tmp } from "../../tests/helpers.ts";

const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof TenantError ? e.code : `other:${e}`; } };

test("tenancy: ids are strict, lowercase path segments; reserved words are refused", () => {
  assert.deepEqual(["acme", "globex-eu", "a1b"].map((i) => code(() => checkTenantId(i))), ["ok", "ok", "ok"]);
  assert.deepEqual(["ab", "Acme", "1acme", "acme-", "ac--me", "acme_eu", "a".repeat(33), "ac me", "..", "", 7].map((i) => code(() => checkTenantId(i))),
    ["invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid"]);
  assert.deepEqual(["api", "hook", "admin", "default", "tenants"].map((i) => code(() => checkTenantId(i))), ["reserved", "reserved", "reserved", "reserved", "reserved"]);
});

test("tenancy: /t/<id>/ paths split strictly; anything ambiguous is refused, not guessed", () => {
  assert.deepEqual(splitTenantPath("/t/acme/hook/hk_1?x=1"), { tenant: "acme", rest: "/hook/hk_1?x=1" });
  assert.deepEqual(splitTenantPath("/t/acme"), { tenant: "acme", rest: "/" });
  assert.deepEqual(splitTenantPath("/hook/hk_1"), { tenant: null, rest: "/hook/hk_1" });
  assert.deepEqual(splitTenantPath("/tx/hook"), { tenant: null, rest: "/tx/hook" }, "only the exact /t/ prefix is a tenant");
  for (const bad of ["/t/", "/t", "/t/API/hook/x", "/t/api/hook/x", "/t/acme/../globex/hook/x", "/t/acme/%2e%2e/globex", "/t/acme%2fglobex/hook",
    "/t/acme//hook", "/t/acme/hook\\x", "/t/acme/./hook", "hook/x", "/hook/%2F..%2Fx"]) assert.equal(splitTenantPath(bad), null, bad);
});

test("tenancy: a tenant dir stays a direct child of <root>/tenants, also through a link", () => {
  const root = tmp();
  assert.equal(tenantDir(root, "acme"), join(root, "tenants", "acme"));
  assert.equal(code(() => tenantDir(root, "../x")), "invalid");
  const outside = tmp();
  mkdirSync(join(root, "tenants"), { recursive: true });
  symlinkSync(outside, join(root, "tenants", "evil"), "junction"); // a junction needs no admin rights on Windows
  assert.equal(code(() => tenantDir(root, "evil")), "escape");
});

test("tenancy: an unknown tenant never mints a data dir, and answers exactly like an unknown hook", async () => {
  const root = tmp();
  const host = new TenantHost({ root, factory: (dataDir) => createApp({ dataDir, allowPrivate: true }) });
  host.provision("acme");
  const acme = host.get("acme")!;
  const hook = acme.createHook({ name: "edr", auth: "none" });
  assert.equal(host.get("nobody"), undefined);
  assert.equal(existsSync(join(root, "tenants", "nobody")), false, "a lookup must not create the tenant");
  assert.deepEqual(host.list(), ["acme"]);
  const srv = await listen((req, res) => {
    const r = host.route(req.url ?? "/");
    if (!r) { res.writeHead(NOT_FOUND.status, NOT_FOUND.headers); return void res.end(NOT_FOUND.body); }
    req.url = r.rest;
    r.app.ingress.handle(req, res).catch(() => { res.writeHead(500); res.end(); });
  });
  try {
    const hit = async (p: string) => { const r = await fetch(srv.url + p, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); return { s: r.status, t: r.headers.get("content-type"), n: r.headers.get("x-content-type-options"), b: await r.text() }; };
    assert.equal((await hit(`/t/acme${hook.url}`)).s, 202);
    const unknownHook = await hit("/t/acme/hook/hk_nope"), unknownTenant = await hit(`/t/globex${hook.url}`), noDefault = await hit(hook.url), bad = await hit("/t/ACME/hook/x");
    assert.equal(unknownHook.s, 404);
    assert.deepEqual(unknownTenant, unknownHook, "status, headers and body identical: tenants cannot be enumerated");
    assert.deepEqual(noDefault, unknownHook, "no default tenant configured: the bare path is unknown too");
    assert.deepEqual(bad, unknownHook);
    assert.equal(existsSync(join(root, "tenants", "globex")), false);
  } finally { await srv.close(); }
});

test("tenancy: two tenants share nothing: keys, hooks, secrets, events and audit chains are separate", async () => {
  const root = tmp();
  const host = new TenantHost({ root, factory: (dataDir) => createApp({ dataDir, allowPrivate: true }), defaultTenant: "acme" });
  host.provision("acme"); host.provision("globex");
  const a = host.get("acme")!, g = host.get("globex")!;
  assert.notDeepEqual(a.key, g.key, "each tenant has its own master key");
  assert.notEqual(readFileSync(join(root, "tenants", "acme", "master.key"), "hex"), readFileSync(join(root, "tenants", "globex", "master.key"), "hex"));
  const hook = a.createHook({ name: "edr", auth: "none" });
  a.secrets.set("SLACK_TOKEN", "xoxb-acme-only");
  const n = (app: typeof a, sql: string) => (app.db.prepare(sql).get() as { n: number }).n;
  assert.equal(n(g, "SELECT COUNT(*) n FROM hooks"), 0);
  assert.equal(g.ingress.hook(hook.id), undefined, "acme's hook id means nothing in globex");
  assert.equal(g.secrets.get("SLACK_TOKEN", { workflow: "w" } as never), undefined, "globex cannot name acme's secret");
  assert.deepEqual(host.route(`${hook.url}`)!.tenant, "acme", "the bare path goes to the default tenant (single-tenant installs keep working)");
  const ga = n(g, "SELECT COUNT(*) n FROM audit");
  a.audit.append("user:alice", "test.marker", { only: "acme" });
  assert.equal(n(g, "SELECT COUNT(*) n FROM audit"), ga, "acme's audit rows never land in globex's chain");
  assert.equal(a.audit.verify().ok, true); assert.equal(g.audit.verify().ok, true);
  assert.notEqual(a.audit.verify().head, g.audit.verify().head);
});

test("tenancy: offboarding crypto-shreds (every key file the app writes is in KEY_FILES) and the tenant is gone", () => {
  const root = tmp();
  const host = new TenantHost({ root, factory: (dataDir) => createApp({ dataDir, allowPrivate: true }) });
  const dir = host.provision("acme");
  const app = host.get("acme")!;
  app.auditExport("alice"); // materializes the audit signing key too
  const keyish = readdirSync(dir).filter((f) => /\.(key|pem)$/.test(f)).sort();
  assert.deepEqual(keyish, [...KEY_FILES].sort(), "a new key file must be added to KEY_FILES so shred destroys it first");
  host.shred("acme", (x) => x.db.close());
  assert.equal(existsSync(dir), false);
  assert.deepEqual(host.list(), []);
  assert.equal(host.route("/t/acme/hook/x"), null);
  assert.equal(code(() => host.shred("acme")), "not_found");
});

test("tenancy: a folder left by a removal that did not finish is never adopted by a new tenant, and shred can finish it", () => {
  const root = tmp();
  const host = new TenantHost({ root, factory: () => ({}) });
  const dir = host.provision("acme");
  assert.equal(code(() => host.provision("acme")), "ok", "provisioning a live tenant again stays harmless");
  // what a shred that stopped partway leaves: no marker, the old database still there
  const left = tmp(), old = join(left, "tenants", "acme");
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, "santo.db"), "the old tenant's events");
  const again = new TenantHost({ root: left, factory: () => ({}) });
  assert.equal(code(() => again.provision("acme")), "leftover");
  assert.deepEqual([again.list(), again.get("acme")], [[], undefined]);
  assert.equal(code(() => again.shred("acme")), "ok");
  assert.equal(existsSync(old), false);
  assert.equal(code(() => again.provision("acme")), "ok");
  assert.deepEqual(readdirSync(old), [".tenant"]);
  mkdirSync(join(left, "tenants", "empty"));
  assert.equal(code(() => again.provision("empty")), "ok", "an empty folder holds nothing to adopt");
  assert.equal(existsSync(dir), true);
});

// Windows will not delete a database another handle holds open: a running server's, when the operator shreds from the CLI.
test("tenancy: a shred stopped by an open database says so, stops serving the tenant, and a second run finishes it", { skip: process.platform !== "win32" }, () => {
  const root = tmp();
  const host = new TenantHost({ root, factory: () => ({}) });
  const dir = host.provision("acme");
  const server = createApp({ dataDir: dir, allowPrivate: true });
  let thrown: unknown;
  try { host.shred("acme"); } catch (e) { thrown = e; }
  assert.ok(thrown instanceof TenantError, String(thrown));
  assert.equal((thrown as TenantError).code, "incomplete");
  assert.match((thrown as TenantError).message, /readable/);
  assert.deepEqual([host.list(), host.get("acme"), existsSync(join(dir, "master.key"))], [[], undefined, false]);
  assert.equal(existsSync(join(dir, "santo.db")), true);
  assert.equal(code(() => host.provision("acme")), "leftover");
  server.db.close();
  assert.equal(code(() => host.shred("acme")), "ok");
  assert.equal(existsSync(dir), false);
});
