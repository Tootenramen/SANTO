// Simulate before switching (PAR-5, ai lane): replay stored events through two triage providers - offline vs a model, or
// an old vs a new analyst - and show what would change before anything live does. Read-only over the store; events are
// pseudonymized and fenced exactly as the engine's ai step does, so the comparison is what production would see.
import type { DatabaseSync } from "node:sqlite";
import type { AIProvider } from "./provider.ts";
import { SYSTEM_GUARD } from "./provider.ts";
import { pseudonymize } from "./redact.ts";
import { fence } from "./harden.ts";
import { parseJsonReply } from "./structured.ts";
import { TRIAGE_INSTRUCTION } from "./eval.ts";

const SEV = ["low", "medium", "high", "critical"];
export type SimRow = { event_id: string; hook_id: string; a: string; b: string; changed: boolean; direction: "up" | "down" | "same" | "invalid" };
export type SimReport = {
  a: string; b: string; events: number; changed: number; up: number; down: number; invalid: { a: number; b: number };
  matrix: Record<string, Record<string, number>>; rows: SimRow[];
};

const sevOf = (text: string) => { const v = parseJsonReply(text).value as { severity?: unknown } | undefined; return typeof v?.severity === "string" && SEV.includes(v.severity) ? v.severity : "invalid"; };

export async function simulate(events: { id: string; hook_id: string; body: string }[], a: AIProvider, b: AIProvider, salt: string): Promise<SimReport> {
  const rows: SimRow[] = [];
  for (const e of events) {
    const prompt = `${TRIAGE_INSTRUCTION}\n${fence(pseudonymize(e.body, salt).text, 60_000)}`;
    const ask = async (p: AIProvider) => { try { return sevOf((await p.complete({ system: SYSTEM_GUARD, prompt })).text); } catch { return "invalid"; } };
    const sa = await ask(a), sb = await ask(b);
    const ia = SEV.indexOf(sa), ib = SEV.indexOf(sb);
    rows.push({ event_id: e.id, hook_id: e.hook_id, a: sa, b: sb, changed: sa !== sb, direction: ia < 0 || ib < 0 ? "invalid" : ib > ia ? "up" : ib < ia ? "down" : "same" });
  }
  const matrix: SimReport["matrix"] = {};
  for (const r of rows) { matrix[r.a] ??= {}; matrix[r.a]![r.b] = (matrix[r.a]![r.b] ?? 0) + 1; }
  return {
    a: a.name, b: b.name, events: rows.length, changed: rows.filter((r) => r.changed).length,
    up: rows.filter((r) => r.direction === "up").length, down: rows.filter((r) => r.direction === "down").length,
    invalid: { a: rows.filter((r) => r.a === "invalid").length, b: rows.filter((r) => r.b === "invalid").length }, matrix, rows,
  };
}

/** The newest stored events (bodies as text), optionally for one hook. */
export function recentEvents(db: DatabaseSync, o: { limit?: number; hookId?: string } = {}): { id: string; hook_id: string; body: string }[] {
  const lim = Math.min(Math.max(1, o.limit ?? 200), 5000);
  return (o.hookId
    ? db.prepare("SELECT id, hook_id, CAST(body AS TEXT) AS body FROM events WHERE hook_id = ? ORDER BY seq DESC LIMIT ?").all(o.hookId, lim)
    : db.prepare("SELECT id, hook_id, CAST(body AS TEXT) AS body FROM events ORDER BY seq DESC LIMIT ?").all(lim)) as { id: string; hook_id: string; body: string }[];
}
