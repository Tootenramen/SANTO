// The note beside an AI step's answer when the fixed rules changed it: the model's own words are said, and a change of
// verdict is never left unsaid.   node --disable-warning=ExperimentalWarning --test web/floor_note.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { floorTriage } from "../server/ai/floor.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "88_insight.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function floorLines"), to = src.indexOf("function floorNote");
const floorReport = vm.runInNewContext(`${src.slice(from, to)}\nfloorReport`) as (out: unknown) => { lines: string[]; rules: string[] };
const floorLines = vm.runInNewContext(`${src.slice(from, to)}\nfloorLines`) as (f: Record<string, unknown>) => string[];
const base = { model_severity: "low", severity: "high" };

test("a raised severity is said with the model's own word; an untouched verdict is not mentioned", () => {
  const lines = floorLines(base);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /said severity "low".*raised it to "high"/);
});

test("an escalated benign is said, with the model's word", () => {
  const lines = floorLines({ ...base, model_verdict: "Benign" });
  assert.match(lines[1], /called it "Benign".*verdict in the answer shown was changed/);
});

test("a benign the step has no word to escalate is said to be still there, not changed", () => {
  const lines = floorLines({ ...base, severity: "low", model_verdict: "benign", verdict_kept: "no word" });
  assert.match(lines[0], /left as it said it/);
  assert.match(lines[1], /"benign" is still in the answer/);
  assert.doesNotMatch(lines[1], /was changed/);
});

test("the server's floor reports disagreements for a benign model on an attack (the case the note is for)", () => {
  assert.ok(floorTriage({ severity: "low", verdict: "benign" }, "ransomware encrypted files; vssadmin delete shadows /all /quiet")?.disagreements.length);
});

test("an agent step's floor has no model word: nothing is claimed to have changed, and agreement says nothing", () => {
  const agent = { severity: "critical", verdict: "malicious", rules: ["c2"], steering: false };
  assert.deepEqual(JSON.parse(JSON.stringify(floorLines({ ...agent, disagreements: [] }))), []);
  const lines = floorLines({ ...agent, disagreements: ["model judged benign; deterministic rules read malicious [c2]"] });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /disagree with the AI.*shown as it gave it/);
  assert.doesNotMatch(lines[0], /undefined|raised|changed/);
});

test("a loop around an AI step says which item was changed, and says how many more it does not list", () => {
  const raised = { floor: { ...base, rules: ["c2"], disagreements: ["model rated low"] } };
  const one = floorReport({ count: 2, items: [{ json: {} }, raised] });
  assert.equal(one.lines.length, 2);
  assert.match(one.lines[0]!, /^Item 2: The model said severity "low"/);
  const many = floorReport({ items: Array.from({ length: 14 }, () => raised) });
  assert.match(many.lines.at(-1)!, /4 more items/);
  assert.deepEqual(JSON.parse(JSON.stringify(many.rules)), ["c2"]);
  assert.equal(floorReport({ items: [{ skipped: true }, { error: "x" }] }).lines.length, 0);
  assert.equal(floorReport(undefined).lines.length, 0);
});

test("a rating the model never sent is not quoted as its own, and a raise is claimed only when the rules set one", () => {
  const set = floorLines({ model_severity: "low", severity_known: false, severity: "high" })[0];
  assert.ok(set.startsWith(`The model gave no severity the fixed rules know. They set it to "high"`), set);
  for (const severity of ["P1", undefined]) {
    const kept = floorLines({ model_severity: "low", severity_known: false, severity, model_verdict: "benign" });
    assert.ok(kept[0].includes("They changed no severity."), kept[0]);
    assert.ok(!kept.join(" ").includes(`said severity`), kept.join(" "));
    assert.equal(kept.length, 2);
  }
});
