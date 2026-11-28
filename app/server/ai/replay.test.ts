// Replay proof: a recorded agent run replays identically with no model; a tampered reply, a tampered tool result or a
// truncated transcript is reported as an exact divergence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "./agent.ts";
import type { ToolSpec, AgentResult } from "./agent.ts";
import type { AIProvider } from "./provider.ts";
import { replayAgent } from "./replay.ts";

const TOOLS: ToolSpec[] = [
  { name: "lookup_ip", description: "IP reputation", kind: "read", indicator: "ipv4", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] },
  { name: "isolate_host", description: "Isolate a host", kind: "act", indicator: "ipv4", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] },
];
const CONTEXT = { alert: "beacon from 10.1.2.3 to 203.0.113.7" };
const BASE = { goal: "Investigate", context: CONTEXT, tools: TOOLS, salt: "s" };

async function record(): Promise<AgentResult> {
  let i = 0;
  const model: AIProvider = { name: "anthropic", async complete(r) {
    const ip = (k: number) => r.prompt.match(/\[IPV4:[0-9a-f]{8}\]/g)![k]!;
    const step = [
      { call: { tool: "lookup_ip", args: { ip: ip(1) } } },
      { call: { tool: "isolate_host", args: { ip: ip(0) } } },
      { final: { verdict: "malicious", severity: "high", confidence: 0.9, summary: "C2 beacon", citations: ["obs-1"] } },
    ][i++]!;
    return { text: JSON.stringify(step), model: "claude-sonnet-5", provider: "anthropic", usage: { input_tokens: 100, output_tokens: 20 } };
  } };
  return runAgent({ ...BASE, provider: model, exec: async () => ({ reputation: "malicious", note: "known C2" }) });
}

test("a recorded run replays identically without a model", async () => {
  const rec = await record();
  assert.equal(rec.transcript.length, 3);
  assert.deepEqual(rec.proposed_actions, [{ tool: "isolate_host", args: { ip: "10.1.2.3" } }]);
  const r = await replayAgent(BASE, rec);
  assert.deepEqual(r.diffs, []);
  assert.equal(r.identical, true);
  assert.equal(r.replayed.usage.cost_usd, 0, "replay costs nothing");
});

test("tampering is caught: a rewritten reply, a rewritten tool result, a missing turn", async () => {
  const rec = await record();
  const reply = structuredClone(rec);
  reply.transcript[2]!.reply = JSON.stringify({ final: { verdict: "benign", severity: "low", confidence: 0.9, summary: "fine", citations: ["obs-1"] } });
  // The rewritten "benign / low" on a beacon also trips the deterministic floor, so the escalations differ too.
  assert.deepEqual((await replayAgent(BASE, reply)).diffs, ["turn 3: recorded reply does not match its hash", "conclusion differs", "escalation reasons differ"]);

  const result = structuredClone(rec);
  result.observations[0]!.result = '{"reputation":"benign"}';
  assert.deepEqual((await replayAgent(BASE, result)).diffs, ["turn 2: prompt differs", "turn 3: prompt differs"]);

  const short = structuredClone(rec);
  short.transcript.pop();
  const s = await replayAgent(BASE, short);
  assert.equal(s.identical, false);
  assert.ok(s.diffs.includes("turn 3: not in the record") && s.diffs.includes("conclusion differs"), s.diffs.join(" | "));
});
