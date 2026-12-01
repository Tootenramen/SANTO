// A connected model can write the same connector actions the offline drafter writes, under the same rules.
import test from "node:test";
import assert from "node:assert/strict";
import { draftWorkflow } from "./author.ts";
import { validateWorkflow } from "../engine/engine.ts";
import { makeApp } from "../../tests/helpers.ts";
import type { AIProvider } from "./provider.ts";

const says = (...replies: unknown[]): AIProvider & { prompts: string[] } => {
  let i = 0;
  const prompts: string[] = [];
  return { name: "m", prompts, async complete(o: { prompt: string }) { prompts.push(o.prompt); return { text: JSON.stringify(replies[Math.min(i++, replies.length - 1)]), model: "m", provider: "m" }; } } as never;
};
const SHAPE = { "$.title": ["string"], "$.agentRealtimeInfo.agentId": ["string"] };
const SAY = "When SentinelOne sees a threat, open a case, ask me, then disconnect the machine.";
const CASE = { id: "c", type: "case", title: "{{ event.body.title }}", severity: "medium" };
const ASK = { id: "ask", type: "approval", message: "Disconnect {{ default(event.body.agentRealtimeInfo.agentId, 'MISSING') }}?" };
const ACT = { id: "act", type: "action", action: "sentinelone.disconnect_agent", input: { agent_ids: ["{{ event.body.agentRealtimeInfo.agentId }}"] } };

test("the model is shown the connector actions and its draft is kept when it follows the rules", async () => {
  const app = makeApp();
  try {
    const p = says({ trigger: {}, steps: [CASE, ASK, ACT] });
    const d = await draftWorkflow({ text: SAY, hookId: "hk_1", shape: SHAPE, provider: p, validate: (w) => validateWorkflow(w, app.packs) });
    assert.equal(d.source, "model", d.notes.join(" | "));
    assert.ok(p.prompts[0]!.includes("sentinelone.disconnect_agent") && p.prompts[0]!.includes("zscaler.block_urls"));
    assert.deepEqual(d.workflow.steps.map((s) => s.type), ["case", "approval", "action"]);
  } finally { app.db.close(); }
});

test("a draft that leaves the action out, puts it before the approval, or invents the target is not kept", async () => {
  const app = makeApp();
  try {
    for (const [name, steps, why] of [
      ["no action", [CASE, ASK], /no "sentinelone\.disconnect_agent" action step/],
      ["no approval first", [CASE, ACT, ASK], /requires an approval step before it/],
      ["invented field", [CASE, ASK, { ...ACT, input: { agent_ids: ["{{ event.body.machine_id }}"] } }], /not a field this source has sent/],
    ] as const) {
      const p = says({ trigger: {}, steps }, { trigger: {}, steps });
      const d = await draftWorkflow({ text: SAY, hookId: "hk_1", shape: SHAPE, provider: p, validate: (w) => validateWorkflow(w, app.packs) });
      assert.equal(d.source, "offline", name);
      assert.match(d.notes.join(" | "), why, name);
      assert.ok(d.workflow.steps.some((s) => s.type === "action"), `${name}: the offline draft still writes the action`);
    }
  } finally { app.db.close(); }
});

test("an action the request never asked for is not kept", async () => {
  const app = makeApp();
  try {
    const p = says({ trigger: {}, steps: [CASE, ASK, ACT] });
    const d = await draftWorkflow({ text: "Open a case for every event", hookId: "hk_1", shape: SHAPE, provider: p, validate: (w) => validateWorkflow(w, app.packs) });
    assert.equal(d.source, "offline");
    assert.ok(!d.workflow.steps.some((s) => s.type === "action"));
  } finally { app.db.close(); }
});
