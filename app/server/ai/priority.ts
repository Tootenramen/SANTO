// CECELIA (fka CELIA), the first slice: of everything that needs a person, what comes first, and why. A score made of
// named parts with fixed weights, so a person can check every position by adding up what is shown. No model, no
// learning, nothing read from the event's own text: only the reading the offline rules already made and what the store
// knows (repeats, case, age). It orders a list. It never hides, closes or lowers anything.
import type { Severity, Verdict } from "./analyst.ts";

/** The parts of a briefing row this reads. `why` is the analyst's own reason list ("tactic: label [rule-id]"). */
export type Rankable = {
  verdict: Verdict; severity: Severity; why: string[]; received_at: number;
  alike?: number; case_id?: string | null; complete?: boolean; simulated?: boolean;
  /** Role labels of things in the event that a person marked as important (server/ai/memory.ts). Only ever adds. */
  important?: string[];
};
export type ScorePart = { reason: string; points: number };
export type Ranked<T> = { item: T; score: number; parts: ScorePart[]; focus: boolean };

const VERDICT: Record<Verdict, number> = { malicious: 40, suspicious: 25, unknown: 15, benign: 0 };
const SEVERITY: Record<Severity, number> = { critical: 30, high: 20, medium: 10, low: 0 };
/** How far along an attack each tactic is: the later the stage, the less time is left. */
const STAGE: Record<string, [number, string]> = {
  "impact": [20, "damage may be happening now"], "exfiltration": [16, "data may be leaving"],
  "command-and-control": [14, "an attacker may be in control"], "lateral-movement": [14, "it may be spreading"],
  "credential-access": [12, "credentials may be taken"], "privilege-escalation": [12, "someone may be gaining control"],
  "persistence": [10, "someone may be digging in"], "defense-evasion": [10, "your visibility may be reduced"],
  "execution": [8, "code may be running"], "collection": [8, "data may be being gathered"],
  "initial-access": [6, "someone may be getting in"], "resource-development": [3, "an attack may be being prepared"],
  "discovery": [3, "someone may be looking around"], "reconnaissance": [3, "someone may be looking around"],
  "exposure": [3, "a weakness, not an attack seen"],
};
const RULE_REASON = /^([a-z-]{3,30}): .*\[[a-z0-9-]{2,40}\]$/;
/** One fixed amount however many: two confirmed facts do not make an alert twice as urgent. */
const IMPORTANT_POINTS = 12;
/** The share of the real, non-routine items marked as the ones to do first (at least one). */
export const FOCUS_SHARE = 0.2;

export function scoreItem(i: Rankable, now: number): { score: number; parts: ScorePart[] } {
  const parts: ScorePart[] = [];
  const add = (points: number, reason: string) => { if (points > 0) parts.push({ reason, points }); };
  add(VERDICT[i.verdict] ?? 0, i.verdict === "unknown" ? "the rules cannot call it" : `the rules read it as ${i.verdict}`);
  add(SEVERITY[i.severity] ?? 0, `${i.severity} severity`);
  const stages = [...new Set(i.why.map((w) => RULE_REASON.exec(w)?.[1]).filter((t): t is string => !!t && Object.hasOwn(STAGE, t)))]
    .sort((a, b) => STAGE[b]![0] - STAGE[a]![0] || a.localeCompare(b));
  if (stages.length) add(STAGE[stages[0]!]![0], `${stages[0]}: ${STAGE[stages[0]!]![1]}`);
  if (stages.length > 1) add(8, `${stages.length} different attack stages in one alert`);
  if (i.verdict === "benign") return { score: total(parts), parts };
  if (i.important?.length) add(IMPORTANT_POINTS, `it involves ${i.important[0]} you confirmed`);
  const alike = Math.max(0, Math.floor(i.alike ?? 0));
  if (alike) add(Math.min(10, Math.round(Math.log2(alike + 1) * 3)), `${alike + 1} alerts like this one`);
  if (i.complete === false) add(6, "part of it was not read");
  if (!i.case_id) {
    add(4, "nobody has opened a case");
    const hours = Math.max(0, Math.floor((now - i.received_at) / 3_600_000));
    add(Math.min(6, Math.floor(hours / 4)), `waiting ${hours} h with no case`);
  }
  return { score: total(parts), parts };
}
const total = (parts: ScorePart[]) => parts.reduce((s, p) => s + p.points, 0);

/** Highest score first; ties go to the newer event, then to the order given. Real events always come before SIMULATED
 *  ones, whatever they score. Every item comes back: ranking never drops one. */
export function rankForAttention<T extends Rankable>(items: T[], now: number): Ranked<T>[] {
  const ranked = items.map((item, n) => ({ item, ...scoreItem(item, now), focus: false, n }))
    .sort((a, b) => Number(!!a.item.simulated) - Number(!!b.item.simulated) || b.score - a.score || b.item.received_at - a.item.received_at || a.n - b.n);
  const real = ranked.filter((r) => !r.item.simulated && r.item.verdict !== "benign");
  for (const r of real.slice(0, Math.ceil(real.length * FOCUS_SHARE))) r.focus = true;
  return ranked.map(({ n: _n, ...r }) => r);
}
