// SEC-14 wiring: GET /api/posture runs security's read-only "doctor" over the live install with the listener settings main.ts uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { makeApp } from "../../tests/helpers.ts";
import { makeAdmin } from "./admin.ts";

async function serve(app: ReturnType<typeof makeApp>, info: Parameters<typeof makeAdmin>[3]) {
  let hosts: string[] = [];
  const s = http.createServer((req, res) => { makeAdmin(app, "boot", hosts, info)(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s.address() as AddressInfo).port;
  hosts = [`127.0.0.1:${port}`];
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => s.close(() => r())) };
}

test("GET /api/posture: findings reflect the real listener (exposed ingress + open hook = not ok), loopback is calmer", async () => {
  const app = makeApp();
  app.createHook({ name: "open", auth: "none" });
  const get = async (info: Parameters<typeof makeAdmin>[3]) => {
    const s = await serve(app, info);
    try {
      const r = await fetch(`${s.url}/api/posture`, { headers: { authorization: "Bearer boot" } });
      assert.equal(r.status, 200);
      return (await r.json()) as { ok: boolean; findings: { id: string; severity: string; fix: string }[]; skipped: { id: string }[] };
    } finally { await s.close(); }
  };
  const wide = await get({ ingress_host: "0.0.0.0" });
  const ids = wide.findings.map((f) => f.id);
  assert.equal(wide.ok, false);
  assert.ok(ids.includes("ingress.exposed_without_tls"), ids.join(","));
  assert.equal(wide.findings.find((f) => f.id === "hooks.unauthenticated")?.severity, "high");
  assert.ok(wide.findings.every((f) => typeof f.fix === "string" && f.fix.length > 0), "every finding says how to fix it");
  const local = await get({});
  assert.ok(!local.findings.some((f) => f.id === "ingress.exposed_without_tls"));
  assert.equal(local.findings.find((f) => f.id === "hooks.unauthenticated")?.severity, "medium");
  assert.ok(local.skipped.some((s) => s.id === "datadir.permissions"), "no data dir given: the check says it was skipped, not passed");
});
