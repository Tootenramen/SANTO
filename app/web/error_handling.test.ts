// What a failed step does to the run, as the builder offers it: an approval gets no "continue" switch, "still mark the
// run failed" exists only with "continue", and a stored approval that has the setting can be cleared.
//   node --disable-warning=ExperimentalWarning --test web/error_handling.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { validateWorkflow } from "../server/engine/engine.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "50_workflows.js"), "utf8").replace(/\r\n/g, "\n");
const code = src.slice(src.indexOf("function errorHandling"), src.indexOf("async function builder"));

type Node = { tag: string; a: Record<string, any>; kids: Node[]; hidden: boolean; set?: (v: boolean) => Promise<void>; label?: string; on?: boolean; setAttribute: (k: string, v: string) => void };
const node = (tag: string, a: Record<string, any> | null, kids: unknown[]): Node => {
  const n: Node = { tag, a: a ?? {}, kids: kids.flat(Infinity).filter(Boolean) as Node[], hidden: !!a?.hidden, setAttribute: (_k, v) => { n.on = v === "true"; } };
  return n;
};
const h = (tag: string, a: Record<string, any> | null, ...kids: unknown[]) => node(tag, a, kids);
const enableSwitch = (on: boolean, label: string, set: (v: boolean) => Promise<void>) => { const n = node("switch", null, []); Object.assign(n, { on, label, set }); return n; };
const draw = vm.runInNewContext(`${code}\nerrorHandling`, { h, enableSwitch, icon: () => null }) as (s: Record<string, unknown>, changed: () => void, redraw: () => void) => Node;
const all = (n: Node | string): Node[] => (typeof n === "string" ? [] : [n, ...n.kids.flatMap(all)]);
const sw = (n: Node, label: string) => all(n).find((x) => x.tag === "switch" && x.label === label);
const marked = (n: Node) => all(n).find((x) => x.a["data-testid"] === "fail-at-end")!;
const wf = (step: Record<string, unknown>) => ({ id: "w", name: "w", trigger: { hook: "h" }, steps: [step] });

test("turning the two switches saves a step the server accepts, and turning continue off drops the mark", async () => {
  const s: Record<string, unknown> = { id: "note", type: "log", message: "x" };
  const el = draw(s, () => {}, () => {});
  assert.equal(marked(el).hidden, true);
  await sw(el, "Continue on error")!.set!(true);
  assert.equal(marked(el).hidden, false);
  await sw(el, "Still mark the run failed")!.set!(true);
  assert.deepEqual([s.continue_on_error, s.fail_at_end], [true, true]);
  assert.deepEqual(validateWorkflow(wf(s)), []);
  await sw(el, "Continue on error")!.set!(false);
  assert.deepEqual(["continue_on_error" in s, "fail_at_end" in s, marked(el).hidden, sw(el, "Still mark the run failed")!.on], [false, false, true, false]);
  assert.deepEqual(validateWorkflow(wf(s)), []);
});

test("an approval gets no switch; a stored setting on one is said and can be removed", () => {
  const clean = draw({ id: "ok", type: "approval", message: "?" }, () => {}, () => {});
  assert.equal(all(clean).filter((x) => x.tag === "switch" || x.tag === "button").length, 0);
  const s: Record<string, unknown> = { id: "ok", type: "approval", message: "?", continue_on_error: true };
  assert.ok(validateWorkflow(wf(s)).some((e) => /not allowed on an approval/.test(e)));
  let redrawn = 0;
  const el = draw(s, () => {}, () => { redrawn++; });
  assert.equal(all(el).filter((x) => x.tag === "switch").length, 0);
  all(el).find((x) => x.tag === "button")!.a.onclick();
  assert.deepEqual(["continue_on_error" in s, redrawn], [false, 1]);
  assert.deepEqual(validateWorkflow(wf(s)), []);
});
