import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

// QA-4: the typecheck is part of `npm test`, so the verify verdict goes RED on a type error.
const root = join(import.meta.dirname, "..");
const tsc = join(root, "node_modules", "typescript", "bin", "tsc");

test("typecheck: tsc --noEmit over server, tests, scripts and bench is clean", () => {
  assert.ok(existsSync(tsc), "typescript is not installed: run `npm install` (devDependency)");
  const r = spawnSync(process.execPath, [tsc, "-p", join(root, "tsconfig.json")], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, `tsc reported errors:\n${r.stdout}${r.stderr}`);
});
