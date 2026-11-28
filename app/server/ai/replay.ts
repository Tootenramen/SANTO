// Replayable AI decisions (ai lane IDEAS, 2026-10-27; beyond parity): an agent run records every prompt's hash and every
// reply (agent.ts `transcript`). Replaying feeds the recorded replies and the recorded tool results back through the SAME
// bounded loop and checks the engine reached the same decisions: identical prompts (by hash), the same tool calls, the
// same proposals for approval, the same conclusion and escalations. An auditor can therefore verify, offline and without
// any model, that what the engine did follows from what the model said, and a tampered reply or transcript is caught.
// Limit: tool results are stored pseudonymized, so a read argument that came from an earlier tool RESULT (not the event)
// cannot be mapped back on replay; that shows up as a reported divergence, never as a silent pass.
import type { AgentOpts, AgentResult } from "./agent.ts";
import { runAgent } from "./agent.ts";
import type { AIProvider } from "./provider.ts";

export type Replay = { identical: boolean; diffs: string[]; replayed: AgentResult };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function replayAgent(o: Omit<AgentOpts, "provider" | "exec">, recorded: AgentResult): Promise<Replay> {
  let turn = 0, obs = 0;
  const scripted: AIProvider = { name: "replay", async complete() {
    const t = recorded.transcript[turn++];
    if (!t) throw new Error("replay: the model was asked more often than recorded");
    return { text: t.reply, model: "replay", provider: "replay", usage: { input_tokens: 0, output_tokens: 0 } };
  } };
  const replayed = await runAgent({ ...o, provider: scripted, price: { input_per_mtok: 0, output_per_mtok: 0 }, exec: async (tool) => {
    const r = recorded.observations[obs++];
    if (!r || r.tool !== tool) throw new Error(`replay: unexpected call to ${tool}`);
    if (r.error !== undefined) throw new Error(r.error);
    return r.result;
  } });
  const diffs: string[] = [];
  if (recorded.transcript.some((t) => t.reply.length >= 16_000)) diffs.push("a recorded reply was clipped: replay cannot be exact");
  if (turn > recorded.transcript.length) diffs.push(`turn ${recorded.transcript.length + 1}: not in the record`);
  const n = Math.max(recorded.transcript.length, replayed.transcript.length);
  for (let i = 0; i < n; i++) {
    const a = recorded.transcript[i], b = replayed.transcript[i];
    if (!a || !b) { diffs.push(`turn ${i + 1}: ${a ? "not reached on replay" : "not in the record"}`); continue; }
    if (a.prompt_sha256 !== b.prompt_sha256) diffs.push(`turn ${i + 1}: prompt differs`);
    if (a.reply_sha256 !== b.reply_sha256) diffs.push(`turn ${i + 1}: recorded reply does not match its hash`);
  }
  if (!same(recorded.trace.map((t) => [t.kind, t.tool ?? null]), replayed.trace.map((t) => [t.kind, t.tool ?? null]))) diffs.push("tool calls differ");
  if (!same(recorded.proposed_actions, replayed.proposed_actions)) diffs.push("proposed actions differ");
  if (!same(recorded.final, replayed.final)) diffs.push("conclusion differs");
  if (recorded.stop_reason !== replayed.stop_reason) diffs.push(`stop reason differs (${recorded.stop_reason ?? "none"} vs ${replayed.stop_reason ?? "none"})`);
  if (!same(recorded.escalate_reasons.filter((r) => !r.startsWith("stopped:")), replayed.escalate_reasons.filter((r) => !r.startsWith("stopped:")))) diffs.push("escalation reasons differ");
  return { identical: diffs.length === 0, diffs, replayed };
}
