// PAR-7 reporting: operational metrics over a time window, computed from the store (no extra bookkeeping):
//   * MTTD  event received -> case opened (cases that cite an event)        * MTTR  case opened -> resolved/closed
//   * MTTA  approval requested -> decided                                    * per-workflow runs, success rate, p50/p90 duration
//   * automation time saved = succeeded runs x the workflow's declared `minutes_saved` (an operator estimate, labelled as such)
//   * AI calls, tokens and cost from run_costs.
// Exportable as JSON or CSV (one row per workflow). Medians, not means: one stuck run must not dominate a report.
import type { DatabaseSync } from "node:sqlite";

const pct = (xs: number[], p: number): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
};

export type WorkflowMetrics = { workflow_id: string; name: string | null; runs: number; succeeded: number; failed: number; rejected: number; in_flight: number; success_rate: number | null; p50_ms: number | null; p90_ms: number | null; minutes_saved_per_run: number | null; minutes_saved: number };
export type Metrics = {
  window: { since: number; until: number };
  events: number; runs: number;
  mttd_ms: number | null; mttr_ms: number | null; mtta_ms: number | null;
  cases: { opened: number; resolved: number; sla_breached: number };
  approvals: { requested: number; approved: number; rejected: number; pending: number };
  automation: { minutes_saved: number; hours_saved: number; estimate: true };
  ai: { calls: number; input_tokens: number; output_tokens: number; cost_usd: number; failures: number };
  workflows: WorkflowMetrics[];
};

export function computeMetrics(db: DatabaseSync, since: number, until: number): Metrics {
  const n = (sql: string, ...a: (number | string)[]) => (db.prepare(sql).get(...a) as { n: number | null }).n ?? 0;
  const nums = (sql: string, ...a: (number | string)[]) => (db.prepare(sql).all(...a) as { v: number }[]).map((r) => r.v).filter((v) => Number.isFinite(v) && v >= 0);
  const wfs = new Map((db.prepare("SELECT id, name, json FROM workflows").all() as { id: string; name: string; json: string }[]).map((w) => {
    let m: unknown; try { m = (JSON.parse(w.json) as { minutes_saved?: unknown }).minutes_saved; } catch { m = undefined; }
    return [w.id, { name: w.name, minutes: typeof m === "number" && m > 0 && m <= 10_000 ? m : null }];
  }));
  const rows = db.prepare(`SELECT workflow_id, COUNT(*) runs, SUM(status='succeeded') ok, SUM(status='failed') bad, SUM(status='rejected') rej,
    SUM(status NOT IN ('succeeded','failed','rejected')) live FROM runs INDEXED BY runs_report WHERE created_at >= ? AND created_at < ? GROUP BY workflow_id ORDER BY runs DESC`).all(since, until) as { workflow_id: string; runs: number; ok: number; bad: number; rej: number; live: number }[];
  const workflows: WorkflowMetrics[] = rows.map((r) => {
    const d = nums("SELECT finished_at - created_at AS v FROM runs WHERE workflow_id=? AND status='succeeded' AND created_at >= ? AND created_at < ? AND finished_at IS NOT NULL", r.workflow_id, since, until);
    const w = wfs.get(r.workflow_id);
    const done = r.ok + r.bad;
    return { workflow_id: r.workflow_id, name: w?.name ?? null, runs: r.runs, succeeded: r.ok, failed: r.bad, rejected: r.rej, in_flight: r.live, success_rate: done ? Math.round((r.ok / done) * 1000) / 1000 : null,
      p50_ms: pct(d, 50), p90_ms: pct(d, 90), minutes_saved_per_run: w?.minutes ?? null, minutes_saved: (w?.minutes ?? 0) * r.ok };
  });
  const minutes = workflows.reduce((a, w) => a + w.minutes_saved, 0);
  const ai = db.prepare("SELECT COUNT(*) calls, SUM(input_tokens) i, SUM(output_tokens) o, SUM(cost_usd) c, SUM(ok=0) f FROM run_costs WHERE at >= ? AND at < ?").get(since, until) as { calls: number; i: number | null; o: number | null; c: number | null; f: number | null };
  return {
    window: { since, until },
    events: n("SELECT COUNT(*) n FROM events WHERE received_at >= ? AND received_at < ?", since, until),
    runs: n("SELECT COUNT(*) n FROM runs WHERE created_at >= ? AND created_at < ?", since, until),
    mttd_ms: pct(nums("SELECT c.created_at - e.received_at AS v FROM cases c JOIN events e ON e.id = c.event_id WHERE c.created_at >= ? AND c.created_at < ?", since, until), 50),
    mttr_ms: pct(nums("SELECT resolved_at - created_at AS v FROM cases WHERE resolved_at IS NOT NULL AND created_at >= ? AND created_at < ?", since, until), 50),
    mtta_ms: pct(nums("SELECT decided_at - requested_at AS v FROM approvals WHERE decided_at IS NOT NULL AND requested_at >= ? AND requested_at < ?", since, until), 50),
    cases: { opened: n("SELECT COUNT(*) n FROM cases WHERE created_at >= ? AND created_at < ?", since, until), resolved: n("SELECT COUNT(*) n FROM cases WHERE resolved_at >= ? AND resolved_at < ?", since, until),
      sla_breached: n("SELECT COUNT(*) n FROM cases WHERE sla_breached_at >= ? AND sla_breached_at < ?", since, until) },
    approvals: { requested: n("SELECT COUNT(*) n FROM approvals WHERE requested_at >= ? AND requested_at < ?", since, until), approved: n("SELECT COUNT(*) n FROM approvals WHERE status='approved' AND requested_at >= ? AND requested_at < ?", since, until),
      rejected: n("SELECT COUNT(*) n FROM approvals WHERE status='rejected' AND requested_at >= ? AND requested_at < ?", since, until), pending: n("SELECT COUNT(*) n FROM approvals WHERE status='pending'") },
    automation: { minutes_saved: minutes, hours_saved: Math.round((minutes / 60) * 10) / 10, estimate: true },
    ai: { calls: ai.calls, input_tokens: ai.i ?? 0, output_tokens: ai.o ?? 0, cost_usd: Math.round((ai.c ?? 0) * 1e6) / 1e6, failures: ai.f ?? 0 },
    workflows,
  };
}

/** One CSV row per workflow (RFC 4180 quoting; cells that a spreadsheet would execute are prefixed with '). */
export function metricsCsv(m: Metrics): string {
  const cols = ["workflow_id", "name", "runs", "succeeded", "failed", "rejected", "in_flight", "success_rate", "p50_ms", "p90_ms", "minutes_saved_per_run", "minutes_saved"] as const;
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // CSV formula injection: workflow names are operator text
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...m.workflows.map((w) => cols.map((c) => cell(w[c])).join(","))].join("\r\n") + "\r\n";
}
