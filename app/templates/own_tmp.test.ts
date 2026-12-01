// A test run leaves nothing in the temp directory. Every app a test makes gets a folder there, and nothing removed them:
// one machine had collected over a million, and making one more then took 339 ms instead of under 1 ms, so each run of
// the suite made the next one slower.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import "./own_tmp.ts";

const ROOT = join(import.meta.dirname, "..");

test("a process that runs a fixture leaves the temp directory as it found it", () => {
  const empty = mkdtempSync(join(tmpdir(), "santo-leftovers-"));
  const script = `
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { DIR, outcome } = await import(${JSON.stringify(pathToFileURL(join(import.meta.dirname, "fixture_run.ts")).href)});
    const t = JSON.parse(readFileSync(join(DIR, "cloud-root-login.json"), "utf8"));
    const seen = await outcome(t, t.fixtures[0], t.fixtures[0].event);
    console.log(JSON.stringify({ ran: seen !== "no run", during: readdirSync(process.argv[1]).length }));
    process.exit(0);`;
  const out = execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", script, empty],
    { cwd: ROOT, encoding: "utf8", env: { ...process.env, TEMP: empty, TMP: empty, TMPDIR: empty } });
  assert.deepEqual(JSON.parse(out.trim().split("\n").at(-1)!), { ran: true, during: 1 }, "while it runs: one folder holds everything");
  assert.deepEqual(readdirSync(empty), []);
  rmSync(empty, { recursive: true });
  assert.equal(existsSync(empty), false);
});

// A test file that makes an app or a folder of its own has to load the helper, itself or through the fixture runner.
test("every packs-side test that makes folders keeps them inside its own", () => {
  const missing: string[] = [];
  let checked = 0;
  for (const dir of ["templates", "packs", "server/packs"]) {
    // Tests and the fixture runner only. server/packs/mocktest.ts makes a folder too, but the product runs it: it removes
    // its own, and must never move a running server's temp directory.
    for (const f of readdirSync(join(ROOT, dir)).filter((n) => n.endsWith(".test.ts") || n === "fixture_run.ts")) {
      const text = readFileSync(join(ROOT, dir, f), "utf8");
      if (!/\bmakeApp\(|\bmkdtempSync\(|\btmp\(\)/.test(text)) continue;
      checked++;
      if (!/^import (?:[^"\n]* from )?"[./a-z]*\/(?:own_tmp|fixture_run)\.ts";/m.test(text)) missing.push(`${dir}/${f}`);
    }
  }
  assert.ok(checked >= 20, `only ${checked} files make folders`);
  assert.deepEqual(missing, []);
});
