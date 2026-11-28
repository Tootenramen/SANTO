// "What SANTO can read from this source": the console's rows, fed with what the server's own functions answer. A partial
// rule says which names would complete it, and a playbook says which of its fields were never sent.
//   node --disable-warning=ExperimentalWarning --test web/coverage.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { readableBy } from "../server/ai/readable.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "32_coverage.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("const coverageField"), to = src.indexOf("// Open when nothing was drafted");
type Row = { label: string; detail: string };
type View = { summary: string[]; ready: Row[]; partial: Row[]; total: number; loose: number };
const coverageView = vm.runInNewContext(`${src.slice(from, to)}\ncoverageView`) as (r: unknown) => View;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const shape = { $: ["object"], "$.severity": ["string"], "$.similarity": ["number"], "$.alert": ["object"], "$.alert.user": ["string"] };
const view = () => plain(coverageView({ events_seen: 1, readable: readableBy(shape), loose_templates: 2 }));

test("a rule that has some of what it needs names what is missing; a ready one names what it reads", () => {
  const v = view();
  const lookalike = v.partial.find((f) => f.detail.startsWith("Has similarity."));
  assert.equal(lookalike?.detail, "Has similarity. Not seen: domain");
  assert.ok(v.ready.some((f) => f.detail === "Reads severity"), JSON.stringify(v.ready));
  assert.deepEqual([v.total, v.loose], [readableBy(shape).field_rules_total, 2]);
});

test("a need that several names would meet says 'one of'", () => {
  const r = { readable: { summary: [], ready: [], field_rules_total: 3, partial: [{ label: "a rule", reads: ["$.a"], missing: [["x", "y"], ["z"]] }] }, loose_templates: 0 };
  assert.deepEqual(plain(coverageView(r)).partial[0], { label: "A rule", detail: "Has a. Not seen: one of x, y; and z" });
});
