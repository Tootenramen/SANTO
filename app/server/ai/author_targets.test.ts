// A model draft's connector actions are held to the rules by what SANTO checks, not only by the prompt (security's note,
// 2026-12-01): an action of the known list must be one the request named, and what it acts on must be a field of the event.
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
const SHAPE = { "$.title": ["string"], "$.agentRealtimeInfo.agentId": ["string"], "$.device.device_id": ["string"] };
const SAY = "When SentinelOne sees a threat, open a case, ask me, then disconnect the machine.";
const CASE = { id: "c", type: "case", title: "{{ event.body.title }}", severity: "medium" };
const ASK = { id: "ask", type: "approval", message: "Disconnect {{ default(event.body.agentRealtimeInfo.agentId, 'MISSING') }}?" };
const ACT = { id: "act", type: "action", action: "sentinelone.disconnect_agent", input: { agent_ids: ["{{ event.body.agentRealtimeInfo.agentId }}"] } };
const OTHER = { id: "act2", type: "action", action: "crowdstrike.contain_host", input: { device_ids: ["{{ event.body.device.device_id }}"] } };

test("a literal target, or a second action nobody asked for, sends the draft back and is not kept", async () => {
  const app = makeApp();
  try {
    for (const [name, steps, why] of [
      ["a literal id", [CASE, ASK, { ...ACT, input: { agent_ids: ["1234567890"] } }], /step "act" writes a fixed target in agent_ids: use a field of the event/],
      ["a literal id in a text", [CASE, ASK, { ...ACT, input: { agent_ids: "1234567890" } }], /step "act" writes a fixed target in agent_ids/],
      ["a second tool", [CASE, ASK, ACT, OTHER], /remove step "act2": the request does not ask to network-contain the host in crowdstrike/i],
    ] as const) {
      const p = says({ trigger: {}, steps }, { trigger: {}, steps });
      const d = await draftWorkflow({ text: SAY, hookId: "hk_1", shape: SHAPE, provider: p, validate: (w) => validateWorkflow(w, app.packs) });
      assert.equal(d.source, "offline", name);
      assert.match(p.prompts[1]!, why, name);
      assert.deepEqual(d.workflow.steps.filter((s) => s.type === "action").map((s) => s.action), ["sentinelone.disconnect_agent"], name);
    }
  } finally { app.db.close(); }
});

test("the same draft is kept when the request names both tools and each target is a field", async () => {
  const app = makeApp();
  try {
    const p = says({ trigger: {}, steps: [CASE, ASK, ACT, OTHER] });
    const d = await draftWorkflow({ text: `${SAY} Also contain the host in CrowdStrike.`, hookId: "hk_1", shape: SHAPE, provider: p, validate: (w) => validateWorkflow(w, app.packs) });
    assert.equal(d.source, "model", d.notes.join(" | "));
    assert.deepEqual(d.workflow.steps.filter((s) => s.type === "action").map((s) => s.action), ["sentinelone.disconnect_agent", "crowdstrike.contain_host"]);
  } finally { app.db.close(); }
});
