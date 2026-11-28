// FR33 Bible F18: the autonomy dial is enforced by the engine's validator, not by a page. suggest = look and recommend only;
// ask = the default, every act is proposed and a human approves; auto = refused until an action can be undone.
import test from "node:test";
import assert from "node:assert/strict";
import { validateAgentStep } from "./agent_step.ts";
import { validateWorkflow } from "../engine/engine.ts";

const actions: Record<string, unknown> = {
  "intel.lookup_ip": { input_schema: { type: "object", properties: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] } },
  "edr.isolate_host": { requires_approval: true, input_schema: { type: "object", properties: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] } },
};
const reg = { action: (ref: string) => (Object.hasOwn(actions, ref) ? { pack: {} as never, name: ref, action: actions[ref] as never } : undefined) };
const read = { action: "intel.lookup_ip", kind: "read" }, act = { action: "edr.isolate_host" };
const step = (o: Record<string, unknown>) => ({ goal: "look into it", tools: [read], ...o });

test("autonomy values: suggest and ask are accepted, auto is refused with the reason, anything else is invalid", () => {
  assert.deepEqual(validateAgentStep(step({ autonomy: "suggest" }), reg), []);
  assert.deepEqual(validateAgentStep(step({ autonomy: "ask", tools: [read, act] }), reg), []);
  assert.deepEqual(validateAgentStep(step({ tools: [read, act] }), reg), [], "no autonomy field behaves as ask");
  assert.match(validateAgentStep(step({ autonomy: "auto" }), reg)[0]!, /need a verified undo/);
  assert.match(validateAgentStep(step({ autonomy: "yolo" }), reg)[0]!, /must be one of suggest, ask, auto/);
});

test("suggest allows read tools only", () => {
  assert.match(validateAgentStep(step({ autonomy: "suggest", tools: [read, act] }), reg).join(), /act tool|read tools only/);
  assert.match(validateAgentStep(step({ autonomy: "suggest", tools: [{ action: "edr.isolate_host", kind: "act" }] })).join(), /read tools only/);
});

test("a suggest-only agent cannot be followed by any step that acts, at any position after it", () => {
  const wf = (after: Record<string, unknown>[]) => ({ id: "w", name: "w", trigger: { hook: "hk" }, steps: [{ id: "inv", type: "agent", ...step({ autonomy: "suggest" }) }, ...after] });
  assert.deepEqual(validateWorkflow(wf([{ id: "note", type: "log", message: "done" }]), reg as never), []);
  for (const bad of [{ id: "go", type: "http", method: "POST", url: "https://x.example/h" }, { id: "go", type: "action", action: "edr.isolate_host", input: { ip: "1.2.3.4" } }]) {
    const errs = validateWorkflow(wf([{ id: "ok", type: "approval", message: "go?" }, bad]), reg as never);
    assert.ok(errs.some((e) => /autonomy suggest means nothing after it may act/.test(e)), `${bad.type}: ${errs.join(" | ")}`);
  }
  const ask = { id: "w", name: "w", trigger: { hook: "hk" }, steps: [{ id: "inv", type: "agent", ...step({ autonomy: "ask", tools: [read, act] }) }, { id: "ok", type: "approval", message: "go?" }, { id: "go", type: "action", action: "edr.isolate_host", input: { ip: "1.2.3.4" } }] };
  assert.deepEqual(validateWorkflow(ask, reg as never), [], "ask: propose, approve, act is the normal path");
});
