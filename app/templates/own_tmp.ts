// Import for its effect, in any test that makes an app or a temp folder. From then on this process's temp directory is
// one new folder, so what it makes there (tests/helpers.ts's tmp() included) is removed with that folder on exit.
// It is also much faster where the temp directory is crowded: see own_tmp.test.ts.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const OWN_TMP = mkdtempSync(join(tmpdir(), "santo-own-"));
// os.tmpdir() reads these each time, and child processes inherit them.
process.env.TEMP = process.env.TMP = process.env.TMPDIR = OWN_TMP;
// A database a test never closed can keep its file locked on Windows: what cannot be removed stays inside this one folder.
process.on("exit", () => { try { rmSync(OWN_TMP, { recursive: true, force: true, maxRetries: 2 }); } catch { /* left behind */ } });
