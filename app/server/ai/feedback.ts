// Feedback flywheel (ai lane IDEA, 2026-10-27): every human decision on what the analyst proposed is a label nobody had
// to write. For each agent step that proposed actions or escalated, the first later approval in the same run that a human
// decided says whether the human went along. This gives the honest, independent measure the golden sets cannot:
// how often analysts accept the AI's proposals, broken down by the AI's verdict and confidence band.
// Read-only over the store; nothing here changes a run. Exported cases are pseudonymized before they leave.
import type { DatabaseSync } from "node:sqlite";
import { pseudonymize } from "./redact.ts";

export type FeedbackRow = {
  run_id: string; workflow_id: string; event_id: string; step_id: string;
  verdict: string; severity: string; confidence: number | null; band: "high" | "medium" | "low" | "none";
  escalated: boolean; proposed: string[];
  decision: "approved" | "rejected"; decided_at: number;
};
export type FeedbackSummary = {
  decisions: number; approved: number; acceptance: number | null;
  by_verdict: Record<string, { approved: number; rejected: number; acceptance: number | null }>;
  by_band: Record<string, { approved: number; rejected: number; acceptance: number | null }>;
  escalated_then_approved: number; escalated_then_rejected: number;
};

const band = (c: number | null): FeedbackRow["band"] => (c === null ? "none" : c >= 0.8 ? "high" : c >= 0.6 ? "medium" : "low");
const ratio = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : null);

/** Agent steps that proposed or escalated, joined to the first human decision after them in the same run. */
export function agentFeedback(db: DatabaseSync, o: { since?: number; limit?: number } = {}): FeedbackRow[] {
  const rows = db.prepare(`SELECT s.run_id, s.idx, s.step_id, s.output_json, r.workflow_id, r.event_id,
      (SELECT a.status FROM approvals a WHERE a.run_id = s.run_id AND a.step_idx > s.idx AND a.status IN ('approved','rejected') ORDER BY a.step_idx LIMIT 1) AS decision,
      (SELECT a.decided_at FROM approvals a WHERE a.run_id = s.run_id AND a.step_idx > s.idx AND a.status IN ('approved','rejected') ORDER BY a.step_idx LIMIT 1) AS decided_at
    FROM run_steps s JOIN runs r ON r.id = s.run_id
    WHERE s.type = 'agent' AND s.status = 'succeeded' AND r.created_at >= ? ORDER BY r.created_at DESC LIMIT ?`)
    .all(o.since ?? 0, Math.min(o.limit ?? 5000, 50_000)) as { run_id: string; step_id: string; output_json: string | null; workflow_id: string; event_id: string; decision: string | null; decided_at: number | null }[];
  const out: FeedbackRow[] = [];
  for (const r of rows) {
    if (r.decision !== "approved" && r.decision !== "rejected") continue;
    let a: { final?: { verdict?: unknown; severity?: unknown; confidence?: unknown }; escalate?: unknown; proposed_actions?: { tool?: unknown }[] };
    try { a = JSON.parse(r.output_json ?? "{}"); } catch { continue; }
    const proposed = Array.isArray(a.proposed_actions) ? a.proposed_actions.map((p) => String(p?.tool ?? "")).filter(Boolean).slice(0, 20) : [];
    if (!proposed.length && a.escalate !== true) continue; // nothing was put to a human
    const c = typeof a.final?.confidence === "number" ? a.final.confidence : null;
    out.push({
      run_id: r.run_id, workflow_id: r.workflow_id, event_id: r.event_id, step_id: r.step_id,
      verdict: typeof a.final?.verdict === "string" ? a.final.verdict : "none", severity: typeof a.final?.severity === "string" ? a.final.severity : "none",
      confidence: c, band: band(c), escalated: a.escalate === true, proposed, decision: r.decision, decided_at: r.decided_at ?? 0,
    });
  }
  return out;
}

export function summarize(rows: FeedbackRow[]): FeedbackSummary {
  const group = (key: (r: FeedbackRow) => string) => {
    const g: FeedbackSummary["by_verdict"] = {};
    for (const r of rows) { const k = key(r); g[k] ??= { approved: 0, rejected: 0, acceptance: null }; g[k][r.decision]++; }
    for (const v of Object.values(g)) v.acceptance = ratio(v.approved, v.approved + v.rejected);
    return g;
  };
  const approved = rows.filter((r) => r.decision === "approved").length;
  return {
    decisions: rows.length, approved, acceptance: ratio(approved, rows.length),
    by_verdict: group((r) => r.verdict), by_band: group((r) => r.band),
    escalated_then_approved: rows.filter((r) => r.escalated && r.decision === "approved").length,
    escalated_then_rejected: rows.filter((r) => r.escalated && r.decision === "rejected").length,
  };
}

/** Labelled cases for the eval set: the pseudonymized event plus what the AI said and what the human decided. */
export function feedbackCases(db: DatabaseSync, rows: FeedbackRow[], salt: string): { id: string; event: string; ai: { verdict: string; severity: string; confidence: number | null; proposed: string[] }; human: string }[] {
  const body = db.prepare("SELECT CAST(body AS TEXT) AS b FROM events WHERE id = ?");
  return rows.map((r) => ({
    id: `fb-${r.run_id}`,
    event: pseudonymize(String((body.get(r.event_id) as { b?: string } | undefined)?.b ?? "").slice(0, 20_000), salt).text,
    ai: { verdict: r.verdict, severity: r.severity, confidence: r.confidence, proposed: r.proposed },
    human: r.decision,
  }));
}
