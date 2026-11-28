// SANTO-LABASE-1 wiring (core): a refused LABASE config is said out loud at startup and audited, never a silent fallthrough.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, tmp } from "../tests/helpers.ts";

test("a refused LABASE config warns and is audited, saying whether AI now goes to the hosted provider", () => {
  const saved = { cfg: process.env.SANTO_LABASE_CONFIG, key: process.env.ANTHROPIC_API_KEY };
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (m: unknown) => { warned.push(String(m)); };
  try {
    const file = join(tmp(), "labase.json");
    writeFileSync(file, JSON.stringify({ enabled: true, host: "api.public.example", port: 1234, model: "m" }));
    process.env.SANTO_LABASE_CONFIG = file;
    for (const [key, where, hosted] of [[undefined, /AI stays on the offline analyst/, false], ["test-not-a-key", /AI goes to the HOSTED provider/, true]] as const) {
      if (key) process.env.ANTHROPIC_API_KEY = key; else delete process.env.ANTHROPIC_API_KEY;
      warned.length = 0;
      const app = makeApp();
      assert.equal(warned.length, 1);
      assert.match(warned[0]!, where);
      assert.match(warned[0]!, /api\.public\.example is not on a private network/);
      const row = app.db.prepare("SELECT data_json FROM audit WHERE action='ai.labase_refused'").get() as { data_json: string };
      assert.equal(JSON.parse(row.data_json).hosted_fallback, hosted);
      app.db.close();
    }
    delete process.env.SANTO_LABASE_CONFIG; delete process.env.ANTHROPIC_API_KEY;
    warned.length = 0;
    makeApp().db.close();
    assert.deepEqual(warned, [], "no config, no warning");
  } finally {
    console.warn = warn;
    if (saved.cfg === undefined) delete process.env.SANTO_LABASE_CONFIG; else process.env.SANTO_LABASE_CONFIG = saved.cfg;
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.key;
  }
});
