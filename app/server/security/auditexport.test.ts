// SEC-3 tests (security lane): signed audit export + the standalone offline verifier, with a tamper corpus.
import test from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { openDb, Audit } from "../store/db.ts";
import { exportAudit, loadAuditKey, checkpointMessage, keyInfo } from "./auditexport.ts";
import type { AuditExport } from "./auditexport.ts";
import { verifyExport, parseStrict } from "../../verifier/verify-audit.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function fixture(n = 6) {
  const dir = mkdtempSync(join(tmpdir(), "santo-audit-"));
  const db = openDb(join(dir, "santo.db"));
  const au = new Audit(db);
  for (let i = 0; i < n; i++) au.append(i % 2 ? "engine" : "human:alice", i % 2 ? "step" : "approval.approved", { i, note: `entry ${i}` }, 1_800_000_000_000 + i);
  const key = loadAuditKey(dir);
  return { dir, db, au, key, x: exportAudit(db, key, 1_800_000_100_000) };
}
const clone = (x: AuditExport): AuditExport => JSON.parse(JSON.stringify(x));
const failed = (v: ReturnType<typeof verifyExport>) => v.checks.filter((c) => !c.ok).map((c) => c.name);
function rehash(x: AuditExport, from: number) { // an attacker who rewrites the chain from `from` onward, consistently
  let prev = from === 0 ? "0".repeat(64) : x.entries[from - 1]!.entry_hash;
  for (const e of x.entries.slice(from)) {
    e.prev_hash = prev;
    const pre = e.v === 2 ? JSON.stringify([prev, e.ts, e.actor, e.action, e.data_json]) : `${prev}|${e.ts}|${e.actor}|${e.action}|${e.data_json}`; // in the row's own format
    e.entry_hash = createHash("sha256").update(pre).digest("hex");
    prev = e.entry_hash;
  }
}

test("audit export: a fresh export verifies with the anchor key; the key is created once (0600 on POSIX)", () => {
  const { dir, key, x } = fixture();
  const v = verifyExport(JSON.stringify(x), key.pub);
  assert.deepEqual(failed(v), []);
  assert.equal(v.ok, true);
  assert.equal(v.entries, 6);
  assert.equal(x.checkpoint.seq, 6);
  assert.equal(v.head, x.entries[5]!.entry_hash);
  assert.equal(loadAuditKey(dir).pub, key.pub, "second load reuses the key");
  if (process.platform !== "win32") assert.equal(statSync(join(dir, "audit_ed25519.pem")).mode & 0o777, 0o600);
});

test("audit export: an empty audit log exports and verifies", () => {
  const { key, x } = fixture(0);
  assert.equal(verifyExport(x, key.pub).ok, true);
  assert.equal(x.checkpoint.entry_count, 0);
});

test("audit export: the tamper corpus is rejected, each for the right reason", () => {
  const { key, x } = fixture();
  const other = generateKeyPairSync("ed25519");
  const otherInfo = keyInfo(other.publicKey);
  const resign = (y: AuditExport, kid = otherInfo.kid) => {
    const { sig: _sig, ...body } = y.checkpoint;
    void _sig;
    y.checkpoint = { ...body, kid, sig: sign(null, checkpointMessage({ ...body, kid }), other.privateKey).toString("base64url") };
  };
  type Case = [name: string, mutate: (y: AuditExport) => AuditExport | string, expectFailed: string[]];
  const corpus: Case[] = [
    ["edit entry data", (y) => { y.entries[2]!.data_json = '{"i":99}'; return y; }, ["chain"]],
    ["edit actor", (y) => { y.entries[0]!.actor = "human:mallory"; return y; }, ["chain"]],
    ["edit timestamp", (y) => { y.entries[3]!.ts += 1; return y; }, ["chain"]],
    ["delete a middle entry", (y) => { y.entries.splice(2, 1); return y; }, ["chain"]],
    ["swap two entries", (y) => { [y.entries[1], y.entries[2]] = [y.entries[2]!, y.entries[1]!]; return y; }, ["chain"]],
    ["rewrite history consistently from entry 3", (y) => { y.entries[3]!.data_json = '{"forged":true}'; rehash(y, 3); return y; }, ["checkpoint-covers-chain"]],
    ["truncate the tail", (y) => { y.entries.pop(); return y; }, ["checkpoint-covers-chain"]],
    ["append an unsigned entry", (y) => { y.entries.push({ ...y.entries.at(-1)!, seq: 7 }); rehash(y, 6); return y; }, ["checkpoint-covers-chain"]],
    ["checkpoint head edited", (y) => { y.checkpoint.head_hash = "f".repeat(64); return y; }, ["checkpoint-signature", "checkpoint-covers-chain"]],
    ["checkpoint count edited", (y) => { y.checkpoint.entry_count = 5; return y; }, ["checkpoint-signature", "checkpoint-covers-chain"]],
    ["checkpoint time edited", (y) => { y.checkpoint.time += 1; return y; }, ["checkpoint-signature"]],
    ["signature bit flip", (y) => { const s = Buffer.from(y.checkpoint.sig, "base64url"); s[5] = s[5]! ^ 1; y.checkpoint.sig = s.toString("base64url"); return y; }, ["checkpoint-signature"]],
    ["forged history re-signed with another key, embedded key swapped too", (y) => { y.entries[1]!.data_json = '{"x":1}'; rehash(y, 1); y.checkpoint.head_hash = y.entries.at(-1)!.entry_hash; resign(y); y.public_key = otherInfo; return y; }, ["checkpoint-kid", "checkpoint-signature"]],
    ["re-signed with another key while claiming the real kid", (y) => { resign(y, key.kid); return y; }, ["checkpoint-signature"]],
    ["checkpoint removed", (y) => { delete (y as Partial<AuditExport>).checkpoint; return y; }, ["checkpoint-shape"]],
    ["wrong format tag", (y) => { y.format = "santo.audit-export/0"; return y; }, ["format"]],
    ["pipe in actor (ambiguous preimage)", (y) => { y.entries[0]!.actor += "|x"; return y; }, ["chain"]],
    ["duplicate-key smuggling", (y) => JSON.stringify(y).replace('"format":', '"format":"evil","format":'), ["parse"]],
    ["not JSON", () => "{not json", ["parse"]],
  ];
  assert.ok(corpus.length >= 10);
  for (const [name, mutate, want] of corpus) {
    const v = verifyExport(mutate(clone(x)), key.pub);
    assert.equal(v.ok, false, `${name} must be rejected`);
    assert.deepEqual(failed(v), want, name);
  }
});

test("audit export: the v1 preimage really is ambiguous on '|' (why the verifier refuses it)", () => {
  const h = (actor: string, action: string) => createHash("sha256").update(`${"0".repeat(64)}|1|${actor}|${action}|{}`).digest("hex");
  assert.equal(h("human:a|approval.approved", "x"), h("human:a", "approval.approved|x"));
});

test("audit export: a pin detects rollback to an older, validly signed export", () => {
  const { db, au, key, x: older } = fixture();
  au.append("engine", "step", { i: 6 }, 1_800_000_000_100);
  const newer = exportAudit(db, key, 1_800_000_200_000);
  const pin = { seq: newer.checkpoint.seq, head_hash: newer.checkpoint.head_hash };
  assert.equal(verifyExport(newer, key.pub, pin).ok, true);
  assert.deepEqual(failed(verifyExport(older, key.pub, pin)), ["pin"]);
  const noPin = verifyExport(older, key.pub);
  assert.equal(noPin.ok, true, "without a pin an older export passes: documented limitation");
  assert.match(noPin.checks.find((c) => c.name === "pin")!.detail, /NOT detectable/);
  assert.deepEqual(failed(verifyExport(newer, key.pub, { seq: 3, head_hash: "a".repeat(64) })), ["pin"], "same seq, different hash = rewritten history");
});

test("audit export: strict parser rejects duplicate keys at any depth and accepts normal JSON", () => {
  assert.throws(() => parseStrict('{"a":1,"a":2}'), /duplicate key "a"/);
  assert.throws(() => parseStrict('{"x":[{"b":1,"b":1}]}'), /duplicate key "b"/);
  assert.throws(() => parseStrict('{"a":1} trailing'), /trailing/);
  assert.throws(() => parseStrict('{"a":"\\u0061","\\u0061":2}'), /duplicate key "a"/, "escaped spellings of the same key");
  assert.deepEqual(parseStrict('{"a":[1,2.5,-3e2,"s\\"q",true,null,{}],"b":{"c":""}}'), { a: [1, 2.5, -300, 's"q', true, null, {}], b: { c: "" } });
});

test("audit export: CLI round trip (export -> standalone verifier, exit codes 0 / 1 / 2)", () => {
  const { dir } = fixture();
  const out = join(dir, "export.json");
  const node = (args: string[]) => execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", ...args], { encoding: "utf8", cwd: ROOT });
  node(["server/security/auditexport.ts", dir, out]);
  const ok = node(["verifier/verify-audit.ts", out, "--public-key", `${out}.pub`, "--pin", `${out}.pin.json`]);
  assert.match(ok, /^VERIFIED {2}6 entries/m);
  const x = JSON.parse(readFileSync(out, "utf8")) as AuditExport;
  x.entries[1]!.data_json = '{"tampered":1}';
  writeFileSync(out, JSON.stringify(x));
  let code = 0, stdout = "";
  try { node(["verifier/verify-audit.ts", out, "--public-key", `${out}.pub`]); } catch (e) { code = (e as { status: number }).status; stdout = (e as { stdout: string }).stdout; }
  assert.equal(code, 1);
  assert.match(stdout, /^FAIL {2}chain/m);
  assert.match(stdout, /^REJECTED$/m);
  let usage = 0;
  try { node(["verifier/verify-audit.ts"]); } catch (e) { usage = (e as { status: number }).status; }
  assert.equal(usage, 2);
});

test("audit export v2 preimage (SEC-10): '|' is safe, v1 -> v2 switch verifies, downgrade and v-flag tampering are refused", () => {
  const k = generateKeyPairSync("ed25519");
  const info = keyInfo(k.publicKey);
  const h2 = (prev: string, ts: number, actor: string, action: string, data: string) => createHash("sha256").update(JSON.stringify([prev, ts, actor, action, data])).digest("hex");
  const h1 = (prev: string, ts: number, actor: string, action: string, data: string) => createHash("sha256").update(`${prev}|${ts}|${actor}|${action}|${data}`).digest("hex");
  const build = (rows: { v?: number; actor: string; action: string }[]): AuditExport => {
    let prev = "0".repeat(64);
    const entries = rows.map((r, i) => {
      const e = { seq: i + 1, ts: 1_800_000_000_000 + i, actor: r.actor, action: r.action, data_json: `{"i":${i}}`, prev_hash: prev, entry_hash: "", ...(r.v ? { v: r.v } : {}) };
      e.entry_hash = (r.v === 2 ? h2 : h1)(prev, e.ts, e.actor, e.action, e.data_json);
      prev = e.entry_hash;
      return e;
    });
    const body = { seq: entries.length, head_hash: prev, entry_count: entries.length, time: 1, kid: info.kid, alg: "Ed25519" as const };
    return { format: "santo.audit-export/1", exported_at: 1, public_key: info, entries, checkpoint: { ...body, sig: sign(null, checkpointMessage(body), k.privateKey).toString("base64url") } };
  };
  const pipe = build([{ v: 2, actor: "human:a|b", action: "approval.approved" }]);
  assert.deepEqual(failed(verifyExport(pipe, info.pub)), [], "v2 accepts '|' because JSON quoting delimits fields");
  assert.notEqual(h2("0".repeat(64), 1, "human:a|approval.approved", "x", "{}"), h2("0".repeat(64), 1, "human:a", "approval.approved|x", "{}"), "no v2 collision");
  assert.deepEqual(failed(verifyExport(build([{ actor: "engine", action: "step" }, { v: 2, actor: "engine", action: "step" }]), info.pub)), [], "v1 then v2");
  assert.deepEqual(failed(verifyExport(build([{ v: 2, actor: "engine", action: "step" }, { actor: "engine", action: "step" }]), info.pub)), ["chain"], "v2 then v1 is a downgrade");
  const flipped = build([{ v: 2, actor: "engine", action: "step" }]);
  delete (flipped.entries[0] as { v?: number }).v;
  assert.deepEqual(failed(verifyExport(flipped, info.pub)), ["chain"], "dropping the v flag breaks the hash");
  const bad = build([{ v: 2, actor: "engine", action: "step" }]);
  (bad.entries[0] as { v?: number }).v = 3;
  assert.deepEqual(failed(verifyExport(bad, info.pub)), ["chain"], "unknown format version");
});

test("audit export carries the v column: rows the store writes as v2 export as v2 and verify", () => {
  const { db, key, x } = fixture(2);
  const hasV = (db.prepare("PRAGMA table_info(audit)").all() as { name: string }[]).some((c) => c.name === "v");
  if (!hasV) { // older store: no column means v1, exported without a v field
    assert.equal(x.entries.some((e) => "v" in e), false);
  } else {
    const vs = (db.prepare("SELECT v FROM audit ORDER BY seq").all() as { v: number | null }[]).map((r) => r.v ?? 1);
    assert.deepEqual(x.entries.map((e) => e.v ?? 1), vs, "export mirrors the stored format per row");
  }
  assert.equal(verifyExport(x, key.pub).ok, true);
});
