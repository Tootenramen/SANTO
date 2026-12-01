// The offline tools (rotatekey.ts, scopesecret.ts) must refuse while the server runs on the same data. "Stop the service" was
// only a sentence: a key rotated under a running server leaves it sealing new secrets with the old key.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { createApp } from "../app.ts";
import { tmp } from "../../tests/helpers.ts";
import { rotateMasterKey, resumeRotation } from "./rotatekey.ts";
import { listScopes, scopeSecret } from "./scopesecret.ts";

const envKey = process.env.SANTO_KEY;
delete process.env.SANTO_KEY;
test.after(() => { if (envKey !== undefined) process.env.SANTO_KEY = envKey; });

function install(dir = tmp()): string {
  const app = createApp({ dataDir: dir, allowPrivate: true });
  app.secrets.set("SLACK_TOKEN", "xoxb-1234567890");
  app.db.close();
  return dir;
}
const keyOf = (dir: string) => readFileSync(join(dir, "master.key"), "utf8");
const freePort = () => new Promise<number>((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)); }); });

test("offline tools: against a real running server, rotating the key and limiting a secret are refused and change nothing", async () => {
  const dir = install(), before = keyOf(dir);
  const [ingress, admin] = [await freePort(), await freePort()];
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|SANTO|OPENAI)_/i.test(k)));
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "..", "main.ts"), "--data", dir, "--ingress-port", String(ingress), "--admin-port", String(admin)], { env, stdio: "ignore" });
  const exited = new Promise((r) => child.once("close", r));
  try {
    const end = Date.now() + 30_000;
    for (;;) {
      try { await fetch(`http://127.0.0.1:${admin}/`); break; } catch { assert.ok(Date.now() < end, "the server did not start"); await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.throws(() => rotateMasterKey(dir), /SANTO is running/);
    assert.throws(() => resumeRotation(dir), /SANTO is running/);
    assert.throws(() => scopeSecret(dir, "SLACK_TOKEN", { packs: ["slack"] }), /SANTO is running/);
    assert.deepEqual([keyOf(dir), existsSync(join(dir, "master.key.next"))], [before, false]);
    assert.deepEqual(listScopes(dir).map((s) => [s.name, s.scopes]), [["SLACK_TOKEN", null]], "listing only reads, so it still works");
  } finally { child.kill(); await exited; }
  // stopped: both go through (the operating system dropped the lock with the process)
  scopeSecret(dir, "SLACK_TOKEN", { packs: ["slack"] });
  rotateMasterKey(dir);
  assert.notEqual(keyOf(dir), before);
});

test("offline tools: a tenant's folder counts as running while the server holds the data folder above it", () => {
  const root = tmp(), dir = join(root, "tenants", "acme");
  mkdirSync(dir, { recursive: true });
  install(dir);
  const server = new DatabaseSync(join(root, "instance.lock")); // as main.ts takes it
  server.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE");
  const before = keyOf(dir);
  try {
    assert.throws(() => rotateMasterKey(dir), /SANTO is running/);
    assert.equal(keyOf(dir), before);
  } finally { server.close(); }
  rotateMasterKey(dir);
  assert.notEqual(keyOf(dir), before);
});

test("offline tools: they let go of the lock, also after a refusal, so the server can start afterwards", () => {
  const dir = install();
  rotateMasterKey(dir);
  assert.throws(() => scopeSecret(dir, "MISSING", { packs: ["slack"] }), /unknown secret/);
  const server = new DatabaseSync(join(dir, "instance.lock"));
  try { server.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE"); } finally { server.close(); }
});
