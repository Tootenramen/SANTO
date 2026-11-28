import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import { entryHash, GENESIS } from "./db.ts";

test("audit v2 preimage: mixed v1 -> v2 chains verify; a v1 row after v2 is a downgrade; tampering is caught", () => {
  const app = makeApp();
  const db = app.db;
  db.exec("DELETE FROM audit");
  // Two legacy v1 rows, written the way the v1 code did.
  let prev = GENESIS;
  for (const [i, act] of ["a", "b"].entries()) {
    const h = entryHash(1, prev, 1000 + i, "sys", act, "{}");
    db.prepare("INSERT INTO audit(ts,actor,action,data_json,prev_hash,entry_hash,v) VALUES(?,?,?,?,?,?,NULL)").run(1000 + i, "sys", act, "{}", prev, h);
    prev = h;
  }
  app.audit.append("sys", "c", { x: 1 });
  app.audit.append("sys", "d", { y: 2 });
  assert.deepEqual({ ...app.audit.verify(), head: undefined }, { ok: true, count: 4, head: undefined });
  assert.deepEqual((db.prepare("SELECT v FROM audit ORDER BY seq").all() as { v: number | null }[]).map((r) => r.v), [null, null, 2, 2]);
  // v1 and v2 of the same fields hash differently (the format is part of what is signed).
  assert.notEqual(entryHash(1, GENESIS, 1, "a", "b", "{}"), entryHash(2, GENESIS, 1, "a", "b", "{}"));
  // Downgrade: relabel the last row v1 with a correct v1 hash -> refused.
  const last = db.prepare("SELECT seq, ts, actor, action, data_json, prev_hash FROM audit ORDER BY seq DESC LIMIT 1").get() as { seq: number; ts: number; actor: string; action: string; data_json: string; prev_hash: string };
  db.prepare("UPDATE audit SET v=NULL, entry_hash=? WHERE seq=?").run(entryHash(1, last.prev_hash, last.ts, last.actor, last.action, last.data_json), last.seq);
  assert.equal(app.audit.verify().reason, "v1 entry after v2 (downgrade)");
  db.prepare("UPDATE audit SET v=2, entry_hash=? WHERE seq=?").run(entryHash(2, last.prev_hash, last.ts, last.actor, last.action, last.data_json), last.seq);
  assert.equal(app.audit.verify().ok, true);
  db.prepare("UPDATE audit SET data_json='{\"y\":3}' WHERE seq=?").run(last.seq);
  assert.equal(app.audit.verify().reason, "hash mismatch");
});

test("audit preimage cannot be made ambiguous: | and control chars refused in actor/action; approver names sanitized", async () => {
  const app = makeApp();
  assert.throws(() => app.audit.append("human:a|b", "c", {}), /may not contain/);
  assert.throws(() => app.audit.append("x", "a\nb", {}), /may not contain/);
  const hook = app.createHook({ name: "h", auth: "none" });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }] });
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  const apr = app.db.prepare("SELECT id FROM approvals").get() as { id: string };
  assert.equal(app.engine.decide(apr.id, "approved", "eve|approval.rejected\n").ok, true);
  const row = app.db.prepare("SELECT actor FROM audit WHERE action='approval.approved'").get() as { actor: string };
  assert.equal(row.actor, "human:eve_approval.rejected_");
  assert.equal(app.audit.verify().ok, true);
});

test("the yielding walk says exactly what verify() says, gives other work a turn, and finds an edit to the oldest row", async () => {
  const app = makeApp();
  for (let i = 0; i < 50; i++) app.audit.append("sys", "n", { i });
  const same = async () => { const a = app.audit.verify(); assert.deepEqual(await app.audit.verifyYielding(7), a); return a; };
  const clean = await same();
  assert.equal(clean.ok, true);
  let turns = 0, going = true;
  const tick = () => { if (going) { turns++; setImmediate(tick); } };
  setImmediate(tick);
  const first = app.audit.verifyYielding(7), joined = app.audit.verifyYielding(7);
  assert.equal(first, joined, "callers during a walk share it");
  await first; going = false;
  assert.ok(turns >= 5, "other work ran during the walk: " + turns);
  // A row written while a walk is running is outside it, and does not make it fail.
  const running = app.audit.verifyYielding(7);
  app.audit.append("sys", "late", {});
  assert.equal((await running).count, clean.count);
  assert.equal((await same()).count, clean.count + 1);
  // Exact multiple of the slice, and the empty chain.
  assert.equal((await app.audit.verifyYielding(clean.count + 1)).ok, true);
  const oldest = (app.db.prepare("SELECT MIN(seq) AS s FROM audit").get() as { s: number }).s;
  app.db.prepare("UPDATE audit SET data_json='{}' || ' ' WHERE seq=?").run(oldest);
  const bad = await same();
  assert.deepEqual([bad.ok, bad.brokenAt], [false, oldest], "nothing is cached: an old row is read again");
  app.db.exec("DELETE FROM audit");
  assert.deepEqual(await app.audit.verifyYielding(), { ok: true, count: 0, head: GENESIS });
});
