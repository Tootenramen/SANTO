// What the console reads back: saved pack settings and which hooks are decoys, each only for users.manage.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { makeApp } from "../../tests/helpers.ts";
import { makeAdmin } from "./admin.ts";

test("GET /api/packs returns saved config, and GET /api/hooks returns canary, to admins only", async () => {
  const app = makeApp();
  const pack = app.packs.byId.get("abuseipdb")!;
  assert.deepEqual(app.configurePack(pack.id, { config: { base_url: "https://own.example.com" } }).errors, []);
  const decoy = app.createHook({ name: "decoy", auth: "none", canary: true }), real = app.createHook({ name: "real", auth: "none" });
  const root = app.auth.createUser(null, { name: "root", role: "admin", password: "correct horse battery staple 1" });
  assert.ok(root.id);
  const adminToken = app.auth.login("root", "correct horse battery staple 1").token;
  const admin = app.auth.authenticate(adminToken)!;
  app.auth.createUser(admin, { name: "vera", role: "viewer", password: "correct horse battery staple 2" });
  const viewer = app.auth.login("vera", "correct horse battery staple 2").token;
  let hosts: string[] = [];
  const s = http.createServer((req, res) => { makeAdmin(app, "boot", hosts, {})(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as AddressInfo).port;
  hosts = [`127.0.0.1:${port}`];
  try {
    const read = async (token: string) => {
      const get = async (path: string) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { authorization: `Bearer ${token}` } }); assert.equal(r.status, 200, path); return r.json(); };
      const packs = (await get("/api/packs")) as { packs: { id: string; config?: unknown }[] };
      const hooks = (await get("/api/hooks")) as { id: string; canary?: boolean }[];
      return { saved: packs.packs.find((k) => k.id === pack.id)!, hooks: Object.fromEntries(hooks.map((h) => [h.id, "canary" in h ? h.canary : "absent"])) };
    };
    const a = await read(adminToken);
    assert.deepEqual(a.saved.config, { base_url: "https://own.example.com" });
    assert.deepEqual(a.hooks, { [decoy.id]: true, [real.id]: false });
    const v = await read(viewer);
    assert.equal("config" in v.saved, false);
    assert.deepEqual(v.hooks, { [decoy.id]: "absent", [real.id]: "absent" });
  } finally { await new Promise<void>((r) => s.close(() => r())); }
});
