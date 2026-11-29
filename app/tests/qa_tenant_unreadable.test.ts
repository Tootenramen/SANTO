// The runtime looks at a tenant's files before serving its app from memory. A look that fails for any reason other than
// "the file is not there" must refuse that request: it cannot tell whether the token still is the tenant's. It must not
// write the tenant off either, so the next request after the file can be read again is served. (Reading a directory where
// the token file should be gives an error that is not ENOENT, on Windows and Linux.)
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, renameSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../server/app.ts";
import { makeAdmin } from "../server/http/admin.ts";
import { makeTenantRuntime } from "../server/tenant_runtime.ts";
import { listen, tmp } from "./helpers.ts";

test("a tenant whose token file cannot be read is refused for that request, and served again once it can", async () => {
  const root = tmp();
  const mk = (dataDir: string) => createApp({ dataDir, allowPrivate: true });
  const defaultApp = mk(root);
  const hosts: string[] = [];
  const rt = makeTenantRuntime({
    dataDir: root, ingressBase: "http://127.0.0.1:1", defaultApp, create: mk,
    makeAdmin: (app, token, _dir, base) => makeAdmin(app, token, hosts, { ingress_base: base }),
    defaultAdmin: makeAdmin(defaultApp, "default-token", hosts),
  });
  const dir = rt.host.provision("acme");
  assert.equal(rt.loadAll(), 1);
  const adm = await listen(rt.admin);
  hosts.push(`127.0.0.1:${adm.port}`);
  const file = join(dir, "api.token");
  const token = readFileSync(file, "utf8").trim();
  const get = async () => (await fetch(`${adm.url}/t/acme/api/hooks`, { headers: { authorization: `Bearer ${token}` } })).status;
  try {
    assert.equal(await get(), 200);
    renameSync(file, `${file}.kept`);
    mkdirSync(file);
    assert.equal(await get(), 404, "unreadable: refused");
    rmdirSync(file);
    renameSync(`${file}.kept`, file);
    assert.equal(await get(), 200, "readable again: served, no restart needed");
  } finally { await adm.close(); }
});
