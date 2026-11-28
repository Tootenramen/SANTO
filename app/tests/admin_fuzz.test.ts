import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fuzzAdmin, routes } from "../qa/fuzz/admin.ts";

// Admin API fuzz (quality): every route in the permission matrix x seeded hostile bodies. See qa/fuzz/admin.ts for the contract.
const root = join(import.meta.dirname, "..");

test("admin fuzz: routes come from the security lane's matrix", () => {
  const r = routes();
  assert.ok(r.length >= 60, `only ${r.length} routes parsed from admin_routes.test.ts`);
  assert.ok(r.some((x) => x.method === "POST" && x.path === "/api/login"));
});

test("admin fuzz: no 5xx, no leaked runtime error or path; server, audit chain and Object.prototype intact afterwards", { timeout: 300_000 }, async () => {
  const res = await fuzzAdmin({ n: 20, seed: 7 });
  // CORE-12 (fixed e5d88a5): a JSON `null` body used to reach handlers that read body.x; non-object bodies are now refused.
  assert.deepEqual(res.findings.map((f) => `${f.route} -> ${f.status} ${f.reply.slice(0, 160)} <body ${f.body.slice(0, 80)}>`), []);
  assert.ok(res.requests >= 400, `${res.requests} requests`);
  assert.equal(res.after.health, 200);
  assert.deepEqual(res.after.audit && (res.after.audit as { ok: boolean }).ok, true);
  assert.equal(res.after.proto, false);
});

/** Boot the real entry point (server/main.ts), send one unauthenticated request, and check the process still serves. */
async function survives(send: (base: string) => Promise<number>, want: (status: number) => boolean) {
  const dataDir = mkdtempSync(join(tmpdir(), "santo-c12-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const srv = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(root, "server", "main.ts"), "--data", dataDir, "--ingress-port", String(port + 1), "--admin-port", String(port)], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  srv.stdout.on("data", (c) => (log += c)); srv.stderr.on("data", (c) => (log += c));
  try {
    for (let i = 0; i < 100 && !log.includes("token"); i++) await new Promise((r) => setTimeout(r, 100));
    const token = readFileSync(join(dataDir, "api.token"), "utf8").trim();
    const base = `http://127.0.0.1:${port}`;
    const status = await send(base).catch(() => 0);
    assert.ok(want(status), `answered ${status} (0 = connection dropped)`);
    const health = await fetch(`${base}/api/health`, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.status, () => 0);
    assert.equal(health, 200, `the server died:\n${log.slice(-600)}`);
  } finally { srv.kill(); }
}
// CORE-12 regressions (fixed e5d88a5). Test names are cited by docs/security/THREAT_MODEL.md A10: keep them stable.

test("admin: an unauthenticated POST /api/login with a JSON null body does not take the process down (CORE-12)", { timeout: 30_000 }, async () => {
  await survives((b) => fetch(`${b}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: "null" }).then((r) => r.status), (s) => s >= 400 && s < 500);
});

// A browser sends the path "//" as is, and a GET carries no Origin check: <img src="http://127.0.0.1:4782//"> on ANY page the
// operator visits reaches new URL("//", base), which throws outside the handler's try.
test("admin: GET // (reachable from any web page) does not take the process down (CORE-12)", { timeout: 30_000 }, async () => {
  await survives((b) => fetch(`${b}//`).then((r) => r.status), (s) => s >= 400 && s < 500);
});

// A client that goes away mid-body (a closed tab during a save, a cancelled curl) makes `for await (const c of req)` reject
// with "aborted", again outside the try. Nothing answers the aborted request, so only survival is checked.
test("admin: a POST whose client disconnects mid-body does not take the process down (CORE-12)", { timeout: 30_000 }, async () => {
  await survives((b) => new Promise<number>((res) => {
    const u = new URL(b);
    const sock = connect(Number(u.port), u.hostname, () => {
      sock.write(`POST /api/login HTTP/1.1\r\nHost: ${u.host}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"name":`);
      setTimeout(() => { sock.destroy(); setTimeout(() => res(-1), 300); }, 200);
    });
    sock.on("error", () => {});
  }), (s) => s === -1);
});
