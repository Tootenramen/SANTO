// tests/helpers.ts makes a folder for every test app. None was removed, and one machine collected over a million of them
// in %TEMP%, where each new one then took so long that the full suite went from 8 minutes to more than 45 (packs and
// docs, 2026-11-30). A test process now removes what it made when it ends.
//   node --disable-warning=ExperimentalWarning --test tests/qa_helpers_tmp.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

test("what a test process makes through tests/helpers.ts is gone when it ends", () => {
  const temp = mkdtempSync(join(tmpdir(), "qa-temp-"));
  try {
    const helpers = pathToFileURL(join(import.meta.dirname, "helpers.ts")).href;
    // a bare folder, an app the test closed, and one it never closed (its database file stays locked on Windows)
    const code = `import { makeApp, tmp } from ${JSON.stringify(helpers)}; tmp(); makeApp().db.close(); globalThis.kept = makeApp(); console.log("made");`;
    const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", code], { env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp }, encoding: "utf8", timeout: 120_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /made/);
    assert.deepEqual(readdirSync(temp), []);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
