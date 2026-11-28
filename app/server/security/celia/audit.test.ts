// SANTO-CELIA-2: the decision chain verifies offline, and a tamper names the line.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { verifyFile, FileAudit } from "./audit.ts";
import { mk, req, grant } from "./fixtures.ts";

function filled() {
  const m = mk([grant()]);
  m.gate.decide(req({ action: "case.read", resource: "cases/1" }));
  m.gate.decide(req());
  m.gate.decide(req({ grantId: "g1" }));
  m.gate.decide(req({ grantId: "g1" }));
  return m;
}

test("chain verifies; a reopened file continues the same chain", () => {
  const { audit } = filled();
  const v = verifyFile(audit.path);
  assert.deepEqual([v.ok, v.count], [true, 5]);
  const again = new FileAudit(audit.path);
  again.append("x", "t", {});
  assert.equal(verifyFile(audit.path).count, 6);
});

test("tamper: editing one line is named by number; deleting, swapping and truncating are caught", () => {
  const { audit } = filled();
  const orig = readFileSync(audit.path, "utf8");
  const lines = orig.trimEnd().split("\n");
  const run = (ls: string[], tail = "\n") => { writeFileSync(audit.path, ls.join("\n") + tail); return verifyFile(audit.path); };

  const edited = lines.slice(); edited[2] = edited[2]!.replace('"deny"', '"allow"').replace('"confirm"', '"allow"');
  assert.notEqual(edited[2], lines[2]);
  let v = run(edited); assert.deepEqual([v.ok, v.brokenAtLine], [false, 3]);

  v = run(lines.filter((_, i) => i !== 1)); assert.deepEqual([v.ok, v.brokenAtLine], [false, 2]);
  const sw = lines.slice(); [sw[1], sw[2]] = [sw[2]!, sw[1]!];
  v = run(sw); assert.deepEqual([v.ok, v.brokenAtLine], [false, 2]);
  v = run(lines, ""); assert.deepEqual([v.ok, v.brokenAtLine], [false, 5]); // missing trailing newline = truncated write
  v = run(["not json", ...lines.slice(1)]); assert.deepEqual([v.ok, v.brokenAtLine], [false, 1]);

  assert.throws(() => new FileAudit(audit.path), /broken at line 1/); // refuses to extend a bad chain
  writeFileSync(audit.path, orig);
  assert.equal(verifyFile(audit.path).ok, true);
});

test("offline CLI: exit 0 on a good file, exit 1 naming the line on a bad one", () => {
  const { audit } = filled();
  const cli = () => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "server/security/celia/audit.ts", "verify", audit.path], { encoding: "utf8" });
  let r = cli(); assert.equal(r.status, 0); assert.match(r.stdout, /^OK 5 entries/);
  const ls = readFileSync(audit.path, "utf8").trimEnd().split("\n");
  ls[3] = ls[3]!.replace("celia.decision", "celia.decisioN");
  writeFileSync(audit.path, ls.join("\n") + "\n");
  r = cli(); assert.equal(r.status, 1); assert.match(r.stdout, /BROKEN at line 4/);
});
