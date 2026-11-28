// docs/security/OPERATIONS.md is executed: every ```sh block runs (no shell; $DATA and $OUT substituted) against a temp data dir
// holding a real audit chain, and must exit 0. A page that lies fails here.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb, Audit } from "../store/db.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("OPERATIONS.md: every sh block runs and succeeds, in order", () => {
  const md = readFileSync(join(ROOT, "docs", "security", "OPERATIONS.md"), "utf8");
  const cmds = [...md.matchAll(/^```sh\r?\n([\s\S]*?)^```\r?$/gm)].flatMap((m) => m[1]!.split("\n").map((l) => l.trim()).filter(Boolean));
  assert.ok(cmds.length >= 2, `found ${cmds.length} commands`);
  const DATA = mkdtempSync(join(tmpdir(), "santo-ops-")), OUT = mkdtempSync(join(tmpdir(), "santo-ops-out-"));
  const au = new Audit(openDb(join(DATA, "santo.db")));
  for (let i = 0; i < 4; i++) au.append("engine", "step", { i });
  const outputs: string[] = [];
  for (const c of cmds) {
    const [bin, ...args] = c.replaceAll("$DATA", DATA).replaceAll("$OUT", OUT).split(/\s+/);
    assert.equal(bin, "node", `only node commands are documented: ${c}`);
    outputs.push(execFileSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" }));
  }
  assert.match(outputs.at(-1)!, /^VERIFIED {2}4 entries/m);
});
