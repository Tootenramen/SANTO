// A failed step's words must point at what is wrong. The inputs are the engine's own messages, produced by running it.
//   node --disable-warning=ExperimentalWarning --test web/failure_words.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function explainFailure"), to = src.indexOf("function stepWhy");
const explain = vm.runInNewContext(src.slice(from, to) + "\nexplainFailure", {}) as (e: string) => string;

async function failure(url: string, event: unknown, setup: (app: ReturnType<typeof makeApp>) => void = () => {}): Promise<string> {
  const app = makeApp({ dbPath: ":memory:" });
  try {
    setup(app);
    const hook = app.createHook({ name: "h", auth: "none" });
    const def = { id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "http" as const, method: "GET", url }] };
    const saved = app.saveWorkflow(def);
    assert.deepEqual(saved.errors, []);
    const r = await app.engine.dryRun(def, { id: "evt_test", hook: hook.id, received_at: 0, headers: {}, body: event, source: "test" } as never);
    return r.steps.find((s) => s.id === "ask")?.error ?? r.error ?? "";
  } finally { app.db.close(); }
}

test("a secret outside its limit is said to be the limit, with where to change it", async () => {
  const err = await failure("https://edr.example.com/a?k={{ secrets.EDR_TOKEN }}", {}, (app) => { app.secrets.set("EDR_TOKEN", "made-up"); app.secrets.vault.setScopes("EDR_TOKEN", { workflows: ["other"] }); });
  assert.match(err, /^expression: secret EDR_TOKEN is not available to workflow w$/);
  assert.equal(explain(err), "The limit on the secret EDR_TOKEN does not include this workflow, so this step sent nothing. An admin can change the limit under Settings, Secrets, Limit.");
  assert.match(explain("expression: secret EDR_TOKEN is not available to pack edr"), /does not include this pack or workflow/);
});

test("a value that would move a request is said to be that, naming the template and not the field names", async () => {
  const err = await failure("https://edr.example.com/hosts/{{ event.body.id }}/sessions", { id: ".." });
  assert.match(err, /^expression: url: /);
  const words = explain(err);
  assert.match(words, /^Nothing was sent: what \{\{ +event\.body\.id +\}\} put into the web address/);
  assert.doesNotMatch(words, /field names in the builder/);
});

test("a missing secret is named, and any other expression error keeps the field-name advice", () => {
  assert.equal(explain("expression: unknown secret EDR_TOKEN"), "The secret EDR_TOKEN that this step uses does not exist. Add it under Settings.");
  assert.equal(explain("expression: unknown secret API_KEY (set it for pack edr)"), "The secret API_KEY that this step uses does not exist. Add it under Settings.");
  assert.match(explain("expression: unknown function nope"), /Check the field names in the builder/);
});
