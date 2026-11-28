// Master-key rotation (rotatekey.ts): everything sealed at rest survives under the new key, the old key opens nothing new,
// a failure changes nothing, and an interrupted rotation can be finished.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createApp } from "../app.ts";
import { tmp, listen, startIngress, signedHeaders, post } from "../../tests/helpers.ts";
import { open } from "./secrets.ts";
import { rotateMasterKey, resumeRotation } from "./rotatekey.ts";
import { openDb } from "../store/db.ts";

const envKey = process.env.SANTO_KEY;
delete process.env.SANTO_KEY; // these tests exercise the key FILE
test.after(() => { if (envKey !== undefined) process.env.SANTO_KEY = envKey; });

async function install() {
  const dir = tmp();
  const app = createApp({ dataDir: dir, allowPrivate: true });
  const sent: string[] = [];
  const chat = await listen((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { sent.push(b); res.end("{}"); }); });
  const hook = app.createHook({ name: "edr" });
  const old = app.rotateHookSecret(hook.id, 3600); // the first secret stays valid in grace: prev_secret_sealed is set
  app.secrets.set("SLACK_TOKEN", "xoxb-1234567890");
  const ask = app.createHook({ name: "ask", auth: "none" });
  app.saveWorkflow({ id: "wty", name: "was this you", trigger: { hook: ask.id }, steps: [
    { id: "ask", type: "ask", title: "Was this you?", form: { type: "object", properties: { yes: { type: "boolean" } } } },
    { id: "notify", type: "http", method: "POST", url: `${chat.url}/msg`, body: { text: "{{ steps.ask.output.url }}" } },
    { id: "w", type: "wait", task: "{{ steps.ask.output.task_id }}" },
  ] });
  app.ingress.ingest(app.ingress.hook(ask.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  await chat.close();
  const link = /\/task\/(tsk_[a-f0-9]{16})#t=([A-Za-z0-9_-]{32})/.exec(sent[0]!)!;
  app.db.close();
  return { dir, hookId: hook.id, firstSecret: hook.secret!, currentSecret: old.secret, task: link[1]!, token: link[2]! };
}
const keyOf = (dir: string) => readFileSync(join(dir, "master.key"), "utf8").trim();

test("rotate: hook secrets (current + in grace), vault secrets and a parked run's task link all work under the new key", async () => {
  const s = await install();
  const before = keyOf(s.dir);
  const r = rotateMasterKey(s.dir, { actor: "user:alice" });
  assert.deepEqual([r.vault, r.hooks, r.capabilities], [1, 1, 1]);
  assert.notEqual(keyOf(s.dir), before);
  assert.equal(existsSync(join(s.dir, "master.key.next")), false);
  // the old key opens nothing that was re-sealed
  const db = openDb(join(s.dir, "santo.db"));
  const row = db.prepare("SELECT secret_sealed, prev_secret_sealed FROM hooks WHERE id=?").get(s.hookId) as { secret_sealed: string; prev_secret_sealed: string };
  assert.throws(() => open(Buffer.from(before, "base64url"), row.secret_sealed));
  assert.throws(() => open(Buffer.from(before, "base64url"), row.prev_secret_sealed));
  db.close();
  // a restarted app on the same dir
  const app = createApp({ dataDir: s.dir, allowPrivate: true });
  const ing = await startIngress(app);
  try {
    for (const secret of [s.currentSecret, s.firstSecret]) assert.equal((await post(`${ing.url}/hook/${s.hookId}`, { a: 1 }, signedHeaders(secret, { a: 1 }))).status, 202, "both hook secrets still verify");
    assert.equal(app.secrets.get("SLACK_TOKEN", { workflow: "w" }), "xoxb-1234567890");
    assert.equal(app.engine.answerTask(s.task, s.token, { yes: true }).ok, true, "the end user's link still works");
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE workflow_id='wty'").get() as { status: string }).status, "succeeded", "the parked run resumed (its sealed capability opened)");
    const a = app.db.prepare("SELECT actor, data_json FROM audit WHERE action='master_key.rotated'").get() as { actor: string; data_json: string };
    assert.equal(a.actor, "user:alice");
    assert.equal(JSON.parse(a.data_json).capabilities, 1);
    assert.equal(app.audit.verify().ok, true);
  } finally { await ing.close(); app.db.close(); }
});

test("rotate: one value that does not open aborts everything - database, key file and .next untouched", async () => {
  const s = await install();
  const before = keyOf(s.dir);
  const db = openDb(join(s.dir, "santo.db"));
  const snap = () => JSON.stringify([db.prepare("SELECT sealed FROM vault ORDER BY name, version").all(), db.prepare("SELECT id, secret_sealed, prev_secret_sealed FROM hooks ORDER BY id").all(), db.prepare("SELECT ctx_json FROM runs ORDER BY id").all()]);
  const bad = app_corrupt(db);
  const want = snap();
  db.close();
  assert.throws(() => rotateMasterKey(s.dir), /./);
  const db2 = openDb(join(s.dir, "santo.db"));
  try { assert.equal(JSON.stringify([db2.prepare("SELECT sealed FROM vault ORDER BY name, version").all(), db2.prepare("SELECT id, secret_sealed, prev_secret_sealed FROM hooks ORDER BY id").all(), db2.prepare("SELECT ctx_json FROM runs ORDER BY id").all()]), want); }
  finally { db2.close(); }
  assert.equal(keyOf(s.dir), before);
  assert.equal(existsSync(join(s.dir, "master.key.next")), false);
  void bad;
});
// QA-3 mutants rotate-same-key and rotate-rollback-cleanup: both survived until these two tests.
test("rotate: a new key equal to the old one is refused and nothing changes", async () => {
  const s = await install();
  const before = keyOf(s.dir);
  assert.throws(() => rotateMasterKey(s.dir, { newKey: Buffer.from(before, "base64url") }), /differ/);
  assert.equal(keyOf(s.dir), before);
  assert.equal(existsSync(join(s.dir, "master.key.next")), false);
});

test("rotate: a write failing INSIDE the transaction rolls back the vault and removes master.key.next", async () => {
  const s = await install();
  const before = keyOf(s.dir);
  const snap = (db: ReturnType<typeof openDb>) => JSON.stringify([db.prepare("SELECT sealed FROM vault ORDER BY name, version").all(), db.prepare("SELECT id, secret_sealed, prev_secret_sealed FROM hooks ORDER BY id").all()]);
  const db = openDb(join(s.dir, "santo.db"));
  const want = snap(db);
  db.exec("CREATE TRIGGER qa_fail BEFORE UPDATE ON hooks BEGIN SELECT RAISE(ABORT, 'qa: write refused'); END"); // the vault UPDATEs ran first
  db.close();
  assert.throws(() => rotateMasterKey(s.dir), /qa: write refused/);
  const db2 = openDb(join(s.dir, "santo.db"));
  try { assert.equal(snap(db2), want); } finally { db2.close(); }
  assert.equal(keyOf(s.dir), before);
  assert.equal(existsSync(join(s.dir, "master.key.next")), false);
});
function app_corrupt(db: ReturnType<typeof openDb>) {
  // a hook whose sealed secret is not openable (tampered, or sealed under some other key)
  db.prepare("INSERT INTO hooks(id,name,auth,secret_sealed,enabled,rate_per_min,max_body,shape_json,created_at) VALUES('hk_bad','bad','santo',?,1,600,1048576,'{}',0)").run(`v1.${randomBytes(12).toString("base64url")}.${randomBytes(16).toString("base64url")}.AAAA`);
  return "hk_bad";
}

test("rotate: an interrupted rotation is refused until --resume, which finishes only when the database proves the new key", async () => {
  const s = await install();
  const before = keyOf(s.dir);
  writeFileSync(join(s.dir, "master.key.next"), randomBytes(32).toString("base64url"));
  assert.throws(() => rotateMasterKey(s.dir), /interrupted/);
  assert.throws(() => resumeRotation(s.dir), "a stale .next (database not re-sealed under it) is not adopted");
  assert.equal(keyOf(s.dir), before);
  // a real crash after the commit: the database is under the new key, master.key still holds the old one
  const nk = randomBytes(32);
  writeFileSync(join(s.dir, "master.key.next"), ""); // clear the stale one first (operator step)
  (await import("node:fs")).rmSync(join(s.dir, "master.key.next"));
  rotateMasterKey(s.dir, { newKey: nk });
  writeFileSync(join(s.dir, "master.key"), before); // as if the rename never happened
  writeFileSync(join(s.dir, "master.key.next"), nk.toString("base64url"));
  resumeRotation(s.dir);
  assert.equal(keyOf(s.dir), nk.toString("base64url"));
  assert.equal(existsSync(join(s.dir, "master.key.next")), false);
});

// IDEAS round 2 #5: rotation stays complete as the product grows. Every place that seals data with the master key, or derives a key
// from it, must be handled by rotatekey.ts (re-sealed) or accepted in its header (changes on rotation). A new site fails here first.
test("rotate: every seal() call site and every master-derived key is known to the rotation tool", async () => {
  const { readdirSync, statSync } = await import("node:fs");
  const ROOT = join(import.meta.dirname, "..", "..");
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : []; });
  const files = walk(join(ROOT, "server"));
  const rel = (p: string) => p.slice(ROOT.length + 1).split("\\").join("/");
  const seals = Object.fromEntries(files.map((p) => [rel(p), (readFileSync(p, "utf8").match(/\bseal\(/g) ?? []).length]).filter(([, n]) => n));
  assert.deepEqual(seals, {
    "server/app.ts": 2,                 // hook secret on create + on rotate          -> re-sealed (hooks.secret_sealed / prev_secret_sealed)
    "server/engine/engine.ts": 1,       // ask-step task-link capability (cap key)    -> re-sealed (runs.ctx_json caps)
    "server/security/rotatekey.ts": 1,  // the re-seal itself
    "server/security/secrets.ts": 1,    // the definition
    "server/security/vault.ts": 2,      // write + planRekey                          -> re-sealed (vault)
  }, "a new seal() site: teach rotatekey.ts to re-seal it, then update this inventory");
  const labels = [...new Set(files.flatMap((p) => [...readFileSync(p, "utf8").matchAll(/hkdfSync\([^;]{0,160}?"(santo\.[a-z]+\/\d+)"/g)].map((m) => m[1]!)))].sort();
  assert.deepEqual(labels, ["santo.binding/1", "santo.cap/1"], "a new key derived from the master key: decide re-seal or accept, in rotatekey.ts");
});
