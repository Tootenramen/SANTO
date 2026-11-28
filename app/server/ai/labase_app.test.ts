// SANTO-LABASE-1: createApp routes to LABASE only for an enabled config. Needs the wiring in server/app.ts (core's file).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LABASE_PROVIDER_NAME } from "./labase.ts";
import { createApp } from "../app.ts";

/** A fake OpenAI-compatible endpoint that answers every completion with reply. */
async function fake(o: { reply: string }) {
  const server = createServer((req, res) => {
    req.resume().on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      model: "gpt-oss-test", choices: [{ finish_reason: "stop", message: { content: o.reply } }], usage: { prompt_tokens: 1, completion_tokens: 1 } })));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { port, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections?.(); }) };
}

test("createApp: no config means the old behaviour; an enabled config routes to LABASE first", async () => {
  const saved = { cfg: process.env.SANTO_LABASE_CONFIG, key: process.env.ANTHROPIC_API_KEY };
  delete process.env.ANTHROPIC_API_KEY; delete process.env.SANTO_LABASE_CONFIG;
  const f = await fake({ reply: "from-labase" });
  try {
    const d = mkdtempSync(join(tmpdir(), "labase-app-"));
    const off = createApp({ dataDir: join(d, "off"), allowPrivate: true });
    assert.equal(off.ai.name, "offline-heuristic", "default: untouched offline provider");
    off.db.close();

    const file = join(d, "labase.json");
    writeFileSync(file, JSON.stringify({ enabled: false, host: "127.0.0.1", port: f.port, model: "gpt-oss-test" }));
    process.env.SANTO_LABASE_CONFIG = file;
    const stillOff = createApp({ dataDir: join(d, "still-off"), allowPrivate: true });
    assert.equal(stillOff.ai.name, "offline-heuristic", "configured but enabled:false is still the old behaviour");
    stillOff.db.close();

    writeFileSync(file, JSON.stringify({ enabled: true, host: "127.0.0.1", port: f.port, model: "gpt-oss-test" }));
    const on = createApp({ dataDir: join(d, "on"), allowPrivate: true });
    assert.equal(on.ai.name, "router");
    const c = await on.ai.complete({ system: "s", prompt: "hello" });
    assert.equal(c.provider, LABASE_PROVIDER_NAME); assert.equal(c.text, "from-labase");
    on.db.close();
  } finally {
    await f.close();
    if (saved.cfg === undefined) delete process.env.SANTO_LABASE_CONFIG; else process.env.SANTO_LABASE_CONFIG = saved.cfg;
    if (saved.key !== undefined) process.env.ANTHROPIC_API_KEY = saved.key;
  }
});
