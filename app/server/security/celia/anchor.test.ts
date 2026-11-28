// A signed head catches what the bare chain cannot: a consistent full rewrite of the file.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { loadAuditKey } from "../auditexport.ts";
import { FileAudit, verifyFile } from "./audit.ts";
import { makeAnchor, verifyAnchor } from "./anchor.ts";

function setup() {
  const d = mkdtempSync(join(tmpdir(), "anchor-"));
  const key = loadAuditKey(d);
  const a = new FileAudit(join(d, "a.jsonl"));
  for (let i = 1; i <= 4; i++) a.append("x", "t", { n: i }, 1000 + i);
  return { d, key, a, path: a.path };
}

test("anchor: verifies on the untouched file, and the file may grow afterwards", () => {
  const { key, a, path } = setup();
  const an = makeAnchor(path, key, 5000);
  assert.deepEqual(verifyAnchor(path, an, key.pub), { ok: true });
  a.append("x", "t", { n: 5 });
  assert.deepEqual(verifyAnchor(path, an, key.pub), { ok: true });
});

test("anchor: a full, internally consistent rewrite passes the chain check but fails the anchor", () => {
  const { d, key, path } = setup();
  const an = makeAnchor(path, key, 5000);
  const forged = join(d, "f.jsonl");
  const f = new FileAudit(forged);
  for (let i = 1; i <= 4; i++) f.append("x", "t", { n: i === 2 ? 99 : i }, 1000 + i); // history with entry 2 changed, chain rebuilt
  writeFileSync(path, readFileSync(forged));
  assert.equal(verifyFile(path).ok, true, "the bare chain is fooled");
  const v = verifyAnchor(path, an, key.pub);
  assert.equal(v.ok, false);
  assert.match(v.reason!, /rewritten/);
});

test("anchor: truncation below the anchor, a forged signature, a wrong key and a broken chain are all refused", () => {
  const { d, key, path } = setup();
  const an = makeAnchor(path, key, 5000);
  const lines = readFileSync(path, "utf8").trimEnd().split("\n");
  writeFileSync(path, lines.slice(0, 2).join("\n") + "\n");
  assert.match(verifyAnchor(path, an, key.pub).reason!, /truncated/);
  writeFileSync(path, lines.join("\n") + "\n");
  assert.equal(verifyAnchor(path, { ...an, head: "f".repeat(64) }, key.pub).reason, "signature does not verify");
  assert.equal(verifyAnchor(path, { ...an, line: 3 }, key.pub).reason, "signature does not verify");
  const other = loadAuditKey(mkdtempSync(join(tmpdir(), "anchor2-")));
  assert.match(verifyAnchor(path, an, other.pub).reason!, /different key/);
  assert.equal(verifyAnchor(path, null, key.pub).reason, "malformed anchor");
  writeFileSync(path, lines.map((l, i) => (i === 1 ? l.replace('"n":2', '"n":7') : l)).join("\n") + "\n");
  assert.match(verifyAnchor(path, an, key.pub).reason!, /chain broken at line 2/);
  assert.throws(() => makeAnchor(path, key), /broken at line 2/);
  void d; void createHash;
});

test("anchor CLI: make then verify exits 0; a rewritten file exits 1", async () => {
  const { spawnSync } = await import("node:child_process");
  const { d, key, path } = setup();
  const run = (...a: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "server/security/celia/anchor.ts", ...a], { encoding: "utf8" });
  // the CLI reads <dataDir>/celia_audit.jsonl
  writeFileSync(join(d, "celia_audit.jsonl"), readFileSync(path));
  const out = join(d, "anchor.json");
  assert.equal(run("make", d, out).status, 0);
  assert.equal(run("verify", d, out, key.pub).status, 0);
  const lines = readFileSync(join(d, "celia_audit.jsonl"), "utf8").trimEnd().split("\n");
  writeFileSync(join(d, "celia_audit.jsonl"), lines.map((l, i) => (i === 0 ? l.replace('"n":1', '"n":8') : l)).join("\n") + "\n");
  const r = run("verify", d, out, key.pub);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /NOT OK/);
});
