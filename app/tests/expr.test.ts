import test from "node:test";
import assert from "node:assert/strict";
import { evalExpr, resolve, checkExpr, ExprError } from "../server/engine/expr.ts";
import type { Ctx } from "../server/engine/expr.ts";

const scope = { event: { body: { user: { email: "A@x.io", tags: ["a", "b"], n: 5 }, sev: "high" } }, steps: { ai: { output: { json: { sev: "low" } } } }, vars: { v: 2 } };
const c = (extra: Partial<Ctx> = {}): Ctx => ({ scope, refs: new Set(), secretsOk: false, ...extra });
const ev = (s: string, cx = c()) => evalExpr(s, cx);

test("paths, literals, comparisons, boolean logic", () => {
  assert.equal(ev("event.body.user.n >= 5 && event.body.sev == 'high'"), true);
  assert.equal(ev("!(event.body.user.n < 5) || false"), true);
  assert.equal(ev("event.body.user.tags[1]"), "b");
  assert.equal(ev("'a' in event.body.user.tags"), true);
  assert.equal(ev("event.body.user.email contains '@'"), true);
  assert.equal(ev("missing.path.here"), undefined);
  assert.equal(ev("event.body.user.tags.length"), 2);
});

test("functions", () => {
  assert.equal(ev("lower(event.body.user.email)"), "a@x.io");
  assert.equal(ev("len(event.body.user.tags)"), 2);
  assert.equal(ev("exists(event.body.user)"), true);
  assert.equal(ev("default(event.nope, 'x')"), "x");
  assert.equal(ev("startswith(event.body.sev, 'hi')"), true);
  assert.throws(() => ev("exec('rm')"), ExprError);
  assert.throws(() => ev("process.exit()"), ExprError);
});

test("no prototype or constructor access, only own properties", () => {
  assert.throws(() => ev("event.__proto__"), /forbidden/);
  assert.throws(() => ev("event.constructor.constructor"), /forbidden/);
  assert.equal(ev("event.body.toString"), undefined);
  assert.equal(ev("vars.hasOwnProperty"), undefined);
  assert.throws(() => ev("a".repeat(600)), /too long/);
  assert.throws(() => ev("1 +"), ExprError);
  assert.throws(() => ev("event.body; drop"), ExprError);
});

test("templates keep types for a single expression and interpolate otherwise", () => {
  assert.equal(resolve("{{ event.body.user.n }}", c()), 5);
  assert.deepEqual(resolve({ a: "{{ vars.v }}", b: ["x-{{ event.body.sev }}"] }, c()), { a: 2, b: ["x-high"] });
  assert.equal(resolve("none: {{ nope }}.", c()), "none: .");
});

test("references to step outputs are recorded for taint tracking", () => {
  const cx = c();
  resolve("{{ steps.ai.output.json.sev }}", cx);
  assert.deepEqual([...cx.refs], ["ai"]);
});

test("secrets only resolve when allowed", () => {
  assert.throws(() => resolve("{{ secrets.KEY }}", c()), /only available in http/);
  assert.equal(resolve("Bearer {{ secrets.KEY }}", c({ secretsOk: true, onSecret: () => "tok" })), "Bearer tok");
});

test("checkExpr accepts good, rejects bad", () => {
  checkExpr("event.a == 1 && lower(event.b) contains 'x'");
  assert.throws(() => checkExpr("event.a =="), ExprError);
});
