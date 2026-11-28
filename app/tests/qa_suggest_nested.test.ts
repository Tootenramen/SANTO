// QA, 2026-11-27 (found and probed by docs, 394bd67): "autonomy suggest means nothing after it may act" is checked on
// each later TOP-LEVEL step only. The control passes today; the nested cases are the open gap.
import test from "node:test";
import assert from "node:assert/strict";
import { validateWorkflow } from "../server/engine/engine.ts";

const agent = { id: "inv", type: "agent", goal: "look into it", autonomy: "suggest", tools: [{ action: "intel.lookup_ip", kind: "read" }] };
const actions: Record<string, unknown> = { "intel.lookup_ip": { input_schema: { type: "object", properties: { ip: { type: "string" } }, required: ["ip"] } } };
const reg = { action: (ref: string) => (Object.hasOwn(actions, ref) ? { pack: {} as never, name: ref, action: actions[ref] as never } : undefined) } as never;
const errorsAfter = (later: Record<string, unknown>) => validateWorkflow({ id: "w", name: "w", trigger: { hook: "hk" }, steps: [agent, later] }, reg);
const refused = (errs: string[]) => errs.some((e) => /autonomy suggest means nothing after it may act/.test(e));
const send = { id: "send", type: "http", method: "POST", url: "https://x.example/h" };
const loop = (inner: unknown) => ({ id: "loop", type: "foreach", items: "{{ event.body.list }}", do: inner });
const both = (inner: unknown) => ({ id: "both", type: "parallel", branches: [inner] });

test("suggest-only control: a later top-level http step is refused, and a nested step that only logs is accepted", () => {
  assert.ok(refused(errorsAfter(send)), errorsAfter(send).join(" | "));
  const quiet = { id: "say", type: "log", message: "m" };
  assert.deepEqual([errorsAfter(loop(quiet)), errorsAfter(both(quiet))], [[], []], "the nested shapes below are otherwise valid");
});

test("suggest-only: an acting step nested in foreach or parallel is refused too", () => {
    for (const [name, step] of [["foreach", loop(send)], ["parallel", both(send)]] as const) assert.ok(refused(errorsAfter(step)), `${name}: ${errorsAfter(step).join(" | ")}`);
  });
