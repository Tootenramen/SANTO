// A template's guard is put into words only where it means exactly that. The meaning is checked with the engine's own
// evaluator, on every guard in the shipped templates.
//   node --disable-warning=ExperimentalWarning --test web/plain_when.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { evalExpr } from "../server/engine/expr.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "web", "src", "70_approvals.js"), "utf8").replace(/\r\n/g, "\n");
const a = src.indexOf("// Shipped templates guard a change with"), b = src.indexOf("function consequences(", a);
const plainWhen = vm.runInNewContext(`${src.slice(a, b)};plainWhen`, {}) as (s: string) => string;

test("the guard on one field, on several, and with a number allowed", () => {
  assert.ok(a >= 0 && b > a, "plainWhen");
  assert.equal(plainWhen("vars.flood && str(event.body.service) == event.body.service && event.body.service != ''"), "vars.flood && event.body.service is non-empty text");
  assert.equal(plainWhen("event.body.user_id != '' && str(event.body.user_id) == event.body.user_id"), "event.body.user_id is non-empty text");
  assert.equal(plainWhen("!(str(event.body.a) == event.body.a && event.body.a != '' && str(event.body.b) == event.body.b && event.body.b != '' && str(event.body.c) == event.body.c && event.body.c != '')"), "!(event.body.a, event.body.b and event.body.c are each non-empty text)");
  assert.equal(plainWhen("(str(event.body.id) == event.body.id || num(event.body.id) == event.body.id) && event.body.id != ''"), "event.body.id is a number or non-empty text");
});

test("the not-blank form the templates use now", () => {
  assert.equal(plainWhen("vars.flood && str(event.body.service) == event.body.service && trim(event.body.service) != ''"), "vars.flood && event.body.service is text that is not blank");
  assert.equal(plainWhen("trim(event.body.user_id) != '' && str(event.body.user_id) == event.body.user_id"), "event.body.user_id is text that is not blank");
  assert.equal(plainWhen("str(event.body.a) == event.body.a && trim(event.body.a) != '' && str(event.body.b) == event.body.b && trim(event.body.b) != ''"), "event.body.a and event.body.b are each text that is not blank");
  assert.equal(plainWhen("(str(event.body.id) == event.body.id || num(event.body.id) == event.body.id) && trim(event.body.id) != ''"), "event.body.id is a number or text that is not blank");
  // an older and a newer guard side by side are not said to be the same thing
  assert.equal(plainWhen("str(event.a) == event.a && event.a != '' && str(event.b) == event.b && trim(event.b) != ''"), "event.a is non-empty text && event.b is text that is not blank");
});

test("anything else is left as written", () => {
  for (const same of [
    "str(event.body.a) == event.body.b && event.body.a != ''",
    "str(event.body.a) == event.body.a && event.body.b != ''",
    "str(event.body.a) == event.body.a || event.body.a != ''",
    "str(event.body.a) != event.body.a && event.body.a != ''",
    "!str(event.body.a) == event.body.a && event.body.a != ''",
    "!event.body.a != '' && str(event.body.a) == event.body.a",
    "mystr(event.body.a) == event.body.a && event.body.a != ''",
    "event.body.a != '' && str(event.body.a) == event.body.ab",
    "str(event.body.a) == event.body.a && trim(event.body.b) != ''",
    "!trim(event.body.a) != '' && str(event.body.a) == event.body.a",
    "mytrim(event.a) != '' && str(event.a) == event.a",
    "x.event.a != '' && str(event.a) == event.a",
    "steps.triage.output.json.severity == 'high'",
  ]) assert.equal(plainWhen(same), same);
});

test("what the words say is what the engine decides", () => {
  const run = (when: string, v: unknown) => !!evalExpr(when, { scope: { event: { body: v === undefined ? {} : { x: v } } }, refs: new Set(), secretsOk: false });
  const values: unknown[] = [undefined, null, "", "a", " ", "\u200b", 0, 5, true, false, [], ["a"], {}, { a: 1 }];
  const seen = (v: unknown) => typeof v === "string" && !/^[\s\p{Cc}\p{Cf}]*$/u.test(v);
  for (const v of values) {
    assert.equal(run("str(event.body.x) == event.body.x && trim(event.body.x) != ''", v), seen(v), `not blank ${JSON.stringify(v)}`);
    assert.equal(run("(str(event.body.x) == event.body.x || num(event.body.x) == event.body.x) && trim(event.body.x) != ''", v), seen(v) || typeof v === "number", `number or not blank ${JSON.stringify(v)}`);
  }
  const text = "str(event.body.x) == event.body.x && event.body.x != ''";
  const either = "(str(event.body.x) == event.body.x || num(event.body.x) == event.body.x) && event.body.x != ''";
  for (const v of values) {
    assert.equal(run(text, v), typeof v === "string" && v !== "", `text ${JSON.stringify(v)}`);
    assert.equal(run(either, v), (typeof v === "string" && v !== "") || typeof v === "number", `either ${JSON.stringify(v)}`);
  }
});

test("no shipped template's guard is left half put into words", () => {
  const whens: string[] = [];
  const walk = (n: unknown) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === "object") for (const [k, v] of Object.entries(n)) { if (k === "when" && typeof v === "string") whens.push(v); else walk(v); } };
  for (const f of readdirSync(join(root, "templates")).filter((f) => f.endsWith(".json"))) walk(JSON.parse(readFileSync(join(root, "templates", f), "utf8")).workflow);
  const guarded = whens.filter((w) => /str\(([\w.]+)\) == \1/.test(w));
  assert.ok(guarded.length >= 20, `${guarded.length} guards`);
  for (const w of guarded) {
    const said = plainWhen(w);
    assert.doesNotMatch(said, /str\(([\w.]+)\) == \1|\[[tbnm]:/, w);
    assert.match(said, /non-empty text|text that is not blank/, w);
  }
});
