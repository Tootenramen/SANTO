// Alert-fatigue helper (ai lane IDEA 5, 2026-10-27): find recurring signatures that the analyst keeps judging benign with
// high confidence and that no human ever pushed back on, and PROPOSE them for tuning. It never suppresses anything:
// the output is a list of suggestions with the evidence (counts, sample runs) a human needs to decide.
// Signature = workflow + hook + the sorted rule ids the findings named. A signature is disqualified by ANY non-benign
// verdict, any escalation, or any rejected approval in its runs: one counterexample is enough to keep a human in the loop.
import type { DatabaseSync } from "node:sqlite";

export type NoiseSuggestion = {
  workflow_id: string; hook_id: string; rules: string[]; runs: number; first_at: number; last_at: number;
  mean_confidence: number; sample_runs: string[]; proposal: string;
};

const RULE_ID = /\[([a-z0-9-]{2,40})\]/g;

export function noiseSuggestions(db: DatabaseSync, o: { now: number; windowDays?: number; minRuns?: number; minConfidence?: number; limit?: number }): NoiseSuggestion[] {
  const since = o.now - Math.min(Math.max(1, o.windowDays ?? 14), 90) * 86_400_000;
  const minRuns = Math.max(3, o.minRuns ?? 10), minConf = Math.max(0.5, o.minConfidence ?? 0.8);
  const rows = db.prepare(`SELECT s.run_id, s.output_json, r.workflow_id, r.created_at, e.hook_id,
      EXISTS(SELECT 1 FROM approvals a WHERE a.run_id = s.run_id AND a.status = 'rejected') AS rejected
    FROM run_steps s JOIN runs r ON r.id = s.run_id JOIN events e ON e.id = r.event_id
    WHERE s.type = 'agent' AND s.status = 'succeeded' AND r.created_at >= ? ORDER BY r.created_at DESC LIMIT 20000`).all(since) as
    { run_id: string; output_json: string | null; workflow_id: string; created_at: number; hook_id: string; rejected: number }[];
  type Acc = { s: Omit<NoiseSuggestion, "mean_confidence" | "proposal">; conf: number; bad: boolean };
  const by = new Map<string, Acc>();
  for (const r of rows) {
    let out: { final?: { verdict?: string; confidence?: number; findings?: { claim?: string }[]; summary?: string }; escalate?: boolean };
    try { out = JSON.parse(r.output_json ?? "{}"); } catch { continue; }
    const f = out.final;
    const text = [...(f?.findings ?? []).map((x) => String(x?.claim ?? "")), String(f?.summary ?? "")].join(" ");
    const rules = [...new Set([...text.matchAll(RULE_ID)].map((m) => m[1]!))].sort();
    const key = JSON.stringify([r.workflow_id, r.hook_id, rules]);
    const a = by.get(key) ?? { s: { workflow_id: r.workflow_id, hook_id: r.hook_id, rules, runs: 0, first_at: r.created_at, last_at: r.created_at, sample_runs: [] }, conf: 0, bad: false };
    a.s.runs++; a.s.first_at = Math.min(a.s.first_at, r.created_at); a.s.last_at = Math.max(a.s.last_at, r.created_at);
    if (a.s.sample_runs.length < 5) a.s.sample_runs.push(r.run_id);
    const c = typeof f?.confidence === "number" && f.confidence >= 0 && f.confidence <= 1 ? f.confidence : 0; // model output: out of range counts as unsure
    a.conf += c;
    if (f?.verdict !== "benign" || out.escalate === true || r.rejected || c < minConf) a.bad = true;
    by.set(key, a);
  }
  return [...by.values()].filter((a) => !a.bad && a.s.runs >= minRuns)
    .map((a) => {
      const mean = Math.round((a.conf / a.s.runs) * 100) / 100;
      const what = a.s.rules.length ? `rules ${a.s.rules.join(", ")}` : "no rule fired";
      return { ...a.s, mean_confidence: mean, proposal: `${a.s.runs} runs of ${a.s.workflow_id} on ${a.s.hook_id} (${what}) were all judged benign at confidence >= ${minConf} with no escalation or rejection. Consider a trigger condition or a dedup window for this pattern; review the sample runs first.` };
    })
    .sort((x, y) => y.runs - x.runs).slice(0, Math.min(o.limit ?? 20, 100));
}
