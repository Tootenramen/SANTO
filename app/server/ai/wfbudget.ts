// Per-workflow daily AI budget (ai lane, 2026-10-27): one noisy workflow (an alert storm on one hook) must not spend the
// whole day's model budget and starve the others. The provider router caps a provider; this caps a workflow. Spend is
// read from run_costs (what was actually billed, failures included) for the current UTC day. When the cap is reached the
// workflow's AI calls go to the offline analyst for the rest of the day: triage continues, nothing goes silent, and the
// completion says why. Wiring (an `ai`/`agent` step field `budget_usd_per_day`) is the engine's.
import type { DatabaseSync } from "node:sqlite";
import type { AIProvider, Completion } from "./provider.ts";

export const DAY_MS = 86_400_000;

/** Dollars billed today (UTC) for runs of one workflow. Unknown -> Infinity (fail closed: offline triage, never a bill). */
export function workflowSpendToday(db: DatabaseSync, workflowId: string, now: number): number {
  const since = Math.floor(now / DAY_MS) * DAY_MS;
  try {
    const row = db.prepare("SELECT COALESCE(SUM(c.cost_usd), 0) AS usd FROM run_costs c JOIN runs r ON r.id = c.run_id WHERE r.workflow_id = ? AND c.at >= ?").get(workflowId, since) as { usd: number } | undefined;
    return typeof row?.usd === "number" && row.usd >= 0 ? row.usd : Number.POSITIVE_INFINITY;
  } catch { return Number.POSITIVE_INFINITY; }
}

/** A provider for one workflow's step: the real one while today's spend is under the cap, the offline one after. */
export function withWorkflowBudget(primary: AIProvider, offline: AIProvider, o: { limitUsd: number; spent: () => number }): AIProvider & { capped: () => boolean } {
  if (!(o.limitUsd >= 0)) throw new Error("budget_usd_per_day must be a number >= 0");
  const capped = () => { const s = o.spent(); return !(s < o.limitUsd); }; // NaN/unknown counts as capped
  return {
    name: primary.name,
    capped,
    async complete(req): Promise<Completion> {
      if (!capped()) return primary.complete(req);
      const c = await offline.complete(req);
      return { ...c, provider: offline.name, model: `${c.model} (workflow daily AI budget reached)` };
    },
  };
}
