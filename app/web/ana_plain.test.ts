// ANA's "what would happen" list: workflow expressions move under "Exact details", warnings and plain facts never do.
//   node --disable-warning=ExperimentalWarning --test web/ana_plain.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "90_ana.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const ANA_EXPR"), to = src.indexOf("function anaWill");
const anaPlain = vm.runInNewContext(`${src.slice(from, to)}\nanaPlain`) as (c: { t: string; d?: string }) => { text: string; hidden: boolean };
const read = (t: string, d?: string) => ({ ...anaPlain({ t, d }) });

test("a condition is said in words and its expression is held back", () => {
  assert.deepEqual(read("Runs the pack action edr.contain", "input fields: device_id · only if steps.triage.output.json.severity == 'high'"),
    { text: "Runs the pack action edr.contain (input fields: device_id) (only in some cases)", hidden: true });
});

test("the warning that what follows runs without asking again stays in view", () => {
  const r = read("Asks for another approval only if its condition holds", "only if vars.risk > 3 · otherwise what is listed below runs without asking again");
  assert.match(r.text, /otherwise what is listed below runs without asking again/);
  assert.doesNotMatch(r.text, /vars\.risk/);
});

test("plain facts stay inline; a templated part is held back; the target in the sentence is never cut", () => {
  assert.deepEqual(read("Writes to the data table blocklist", "other workflows may act on what is in it"),
    { text: "Writes to the data table blocklist (other workflows may act on what is in it)", hidden: false });
  assert.deepEqual(read("Sends POST to {{ secrets.TICKETS_URL }}", "using secret TICKETS_URL (value never shown) · text body: {{ event.body.alert }}"),
    { text: "Sends POST to {{ secrets.TICKETS_URL }} (using secret TICKETS_URL (value never shown))", hidden: true });
  assert.deepEqual(read("Finishes the run"), { text: "Finishes the run", hidden: false });
});
