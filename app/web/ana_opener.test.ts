// ANA says who opened a case. One the engine opened because the rules read an attack nobody had been shown is not credited
// to the automation. The floor case here is one the real engine opened.   node --disable-warning=ExperimentalWarning --test web/ana_opener.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "90_ana.js"), "utf8").replace(/\r\n/g, "\n");
const body = src.slice(src.indexOf("function anaOpener"), src.indexOf("function anaCase("));
const anaOpener = vm.runInNewContext(`${body};anaOpener`) as (c: unknown, actor?: string) => string;

test("a case the engine opened by itself is said to be the fixed rules' doing", async () => {
  // a model that calls an attack something the workflow's gate never asks about, and a run that shows nobody anything
  const app = makeApp({ ai: { name: "obedient", complete: async () => ({ text: JSON.stringify({ severity: "low", verdict: "noise" }), model: "m", provider: "obedient" }) } });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "triage", type: "ai", instruction: "triage", expect_keys: ["severity", "verdict"] }, { id: "note", type: "log", message: "done" },
  ] }).errors, []);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ description: "ransomware encrypted files; vssadmin delete shadows /all /quiet" })), authReason: "t", source: "t" });
  await app.engine.idle();
  const row = app.db.prepare("SELECT title, tags_json FROM cases").get() as { title: string; tags_json: string } | undefined;
  assert.ok(row, "the engine opened a case");
  assert.ok(anaOpener(row, "engine").startsWith("SANTO's fixed rules opened it, not a step of the automation"), `${row.title} ${row.tags_json}`);
});

test("an ordinary case keeps its opener, and a floor tag alone claims nothing", () => {
  assert.equal(anaOpener({ title: "Impossible travel", tags_json: "[]" }, "engine"), "An automation opened it.");
  assert.equal(anaOpener({ title: "Flood in building 2", tags: ["floor"] }, "engine"), "An automation opened it.");
  assert.equal(anaOpener({ title: "x" }, "dana"), "It was opened by dana.");
  assert.equal(anaOpener({ title: "x" }), "I cannot see who opened it.");
});
