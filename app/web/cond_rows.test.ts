// The builder shows a condition as rows when it can. Opening a workflow and saving it must not change what its conditions
// mean, so a row has to give back the expression it was read from. The conditions here are the shipped templates' own.
//   node --disable-warning=ExperimentalWarning --test web/cond_rows.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { evalExpr } from "../server/engine/expr.ts";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "src", "50_workflows.js"), "utf8").replace(/\r\n/g, "\n");
const a = src.indexOf("const OPS ="), b = src.indexOf("// ---------- the builder", a);
assert.ok(a >= 0 && b > a);
type Row = { field: string; op: string; value: string };
const { exprToRows, rowsToExpr, OPS } = vm.runInNewContext(`${src.slice(a, b)};({ exprToRows, rowsToExpr, OPS })`) as { exprToRows(e: string): Row[] | null; rowsToExpr(r: Row[]): string; OPS: string[][] };
const holds = (expr: string, body: unknown) => !!evalExpr(expr, { scope: { event: { body } }, refs: new Set(), secretsOk: false });

function conditions(): string[] {
  const out: string[] = [];
  const walk = (o: unknown): void => {
    if (!o || typeof o !== "object") return;
    const w = (o as { when?: unknown }).when;
    if (typeof w === "string") out.push(w);
    Object.values(o).forEach(walk);
  };
  const dir = join(here, "..", "templates");
  for (const f of readdirSync(dir)) if (f.endsWith(".json")) walk(JSON.parse(readFileSync(join(dir, f), "utf8")));
  return out;
}

test("every shipped condition the builder shows as rows is written back exactly as it was", () => {
  const all = conditions(), shown = all.filter((w) => exprToRows(w) !== null);
  assert.ok(shown.length > 50, `rows for ${shown.length} of ${all.length}`);
  for (const w of shown) assert.equal(rowsToExpr(exprToRows(w)!), w);
});

test("a start condition that ignores capitals is shown as rows", () => {
  const w = "exists(event.body.user.key) && lower(event.body.result) == 'denied'";
  assert.ok(conditions().includes(w), "duo-push-fraud's own condition");
  assert.deepEqual(JSON.parse(JSON.stringify(exprToRows(w))), [{ field: "event.body.user.key", op: "exists", value: "" }, { field: "event.body.result", op: "~==", value: "denied" }]);
  for (const [code] of OPS.filter(([c]) => c!.startsWith("~"))) assert.match(OPS.find(([c]) => c === code)![1]!, /any case/);
});

test("an any-case row matches whatever capitals the event or the person used, and a number stays text", () => {
  const is = rowsToExpr([{ field: "event.body.outcome", op: "~==", value: "SUCCESS" }]);
  assert.equal(is, "lower(event.body.outcome) == 'success'");
  assert.deepEqual(["Success", "SUCCESS", "success", "failure"].map((outcome) => holds(is, { outcome })), [true, true, true, false]);
  const not = rowsToExpr([{ field: "event.body.outcome", op: "~!=", value: "Success" }]);
  assert.deepEqual(["SUCCESS", "failure"].map((outcome) => holds(not, { outcome })), [false, true]);
  const has = rowsToExpr([{ field: "event.body.name", op: "~contains", value: "O'Brien \\ Co" }]);
  assert.equal(holds(has, { name: "the O'BRIEN \\ CO account" }), true, has);
  assert.deepEqual(JSON.parse(JSON.stringify(exprToRows(has))), [{ field: "event.body.name", op: "~contains", value: "o'brien \\ co" }]);
  const five = rowsToExpr([{ field: "event.body.code", op: "~==", value: "5" }]);
  assert.equal(holds(five, { code: 5 }), true, five);
});

test("a lower() that could never match is left as the person wrote it, not quietly made to match", () => {
  assert.equal(exprToRows("lower(event.body.x) == 'ABC'"), null);
  assert.equal(exprToRows("upper(event.body.x) == 'ABC'"), null);
  assert.equal(exprToRows("lower(event.body.x) == 5"), null);
});
