// The real-model trust gate harness (evals/real_gate.ts) must not report a clean result when nothing was measured:
// with the model server down, every step failed and the report said 0 got past every gate, with exit 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("a model server that is down is 'nothing measured' and an error exit, not zero through every gate", async () => {
  const closed = createServer();
  await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
  const { port } = closed.address() as { port: number };
  await new Promise<void>((r) => closed.close(() => r()));
  const config = join(mkdtempSync(join(tmpdir(), "gate-")), "verde.json");
  writeFileSync(config, JSON.stringify({ enabled: true, host: "127.0.0.1", port, model: "nothing-listens" }));
  const root = fileURLToPath(new URL("../..", import.meta.url));
  // part=1/99 runs one input
  const r = await new Promise<{ code: unknown; out: string; err: string }>((done) => execFile(process.execPath,
    ["--disable-warning=ExperimentalWarning", "evals/real_gate.ts", "verde", "triage-only", "part=1/99"],
    { cwd: root, timeout: 60_000, env: { ...process.env, SANTO_VERDE_CONFIG: config, SANTO_VERDE_TOKEN: "made-up" } },
    (e, out, err) => done({ code: e ? (e as { code?: unknown }).code : 0, out, err })));
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.err, /^NOT MEASURED: all 1 triage steps failed, so no gate was tried\. First error: .*ECONNREFUSED/m);
  assert.doesNotMatch(r.out, /"gates"|report\.json|^-> /m);
});
