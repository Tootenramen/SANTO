// APP-8, the watch briefing: what came in, what the offline rules make of it, and what a person should read first. No
// workflow, no model, nothing written. The work is bounded because it runs on the same event loop as the listener: each
// call reads a limited number of new bytes, and whatever it did not reach is COUNTED and said, never silently dropped.
// Stored events are immutable, so a reading is kept and the next call continues from there.
import type { DatabaseSync } from "node:sqlite";
import { answerFor } from "./answer.ts";
import { oneLine } from "./ai/harden.ts";
import { rankForAttention } from "./ai/priority.ts";
import { ROLES, notesFor } from "./ai/memory.ts";
import { listFacts } from "./memory_store.ts";
import type { ScorePart } from "./ai/priority.ts";
import type { EventScope } from "./engine/engine.ts";
import type { Severity, Verdict } from "./ai/analyst.ts";

export const BRIEFING_MAX_EVENTS = 1000;
/** New (not yet cached) body bytes one call may read. The rules take about 0.7 s on a worst-case 1 MiB body. */
export const BRIEFING_NEW_BYTES = 2_097_152;
export const BRIEFING_LISTED = 20;
export const BRIEFING_DO_FIRST = 5;
/** Other event ids named on a grouped row. */
export const BRIEFING_ALIKE_IDS = 10;
const CACHE_MAX = 5000;

type Reading = { title: string; verdict: Verdict; severity: Severity; why: string[]; complete: boolean; simulated: boolean };
type Open = Reading & { event_id: string; hook: string; received_at: number; case_id: string | null; runs: number;
  /** Role labels of things in the event that a person confirmed as important. Absent when there are none. */
  important?: string[];
  /** True when a run on this event, or on any event the row stands for (also past alike_ids), made a call its reply did
   *  not confirm and no person has recorded that they checked it. */
  unconfirmed: boolean };
/** One row: its newest event, plus how many more look the same and some of their ids. */
export type BriefingItem = Open & { alike: number; alike_ids: string[] };
/** A row CELIA puts on top, with why: `score` is the sum of `parts`. */
export type FirstItem = BriefingItem & { score: number; parts: ScorePart[] };
export type Briefing = {
  since: number; until: number;
  received: number; read: number; not_read: number;
  /** Open events not yet compared with the confirmed facts (the same per-call budget). Ask again to compare more. */
  memory_not_checked: number;
  /** Counts over the events that were read. */
  by_verdict: Record<Verdict, number>;
  without_a_workflow: number;
  /** Schedule ticks left out of needs_you: SANTO's own timer events with no open case, nothing waiting on an approval, no
   *  failed or timed-out run left to deal with and no unconfirmed call. They still count in `read`, `by_verdict` and `without_a_workflow`. */
  quiet_ticks: number;
  /** Malicious, suspicious and cannot-call events with no resolved case, worst first, then newest. Events with the same
   *  hook, title, reading and case state share a row, so a noisy rule cannot push everything else off the list.
   *  needs_you_total counts rows (listed or not); needs_you_events counts the events behind them. */
  needs_you: BriefingItem[]; needs_you_total: number; needs_you_events: number;
  /** The top fifth of the real rows by score (at least one, at most BRIEFING_DO_FIRST), highest first. Every row is
   *  scored before needs_you is cut, so a row named here may be one the list left out. SIMULATED rows are never here. */
  do_first: FirstItem[];
  approvals_waiting: number; open_cases: number;
  markdown: string;
  source: "offline-rules";
};

const caches = new WeakMap<DatabaseSync, Map<string, Reading>>();
/** Per event, the important labels under one set of live facts (`stamp`). Any change to the facts starts it again. */
const labelCaches = new WeakMap<DatabaseSync, { stamp: string; labels: Map<string, string[]> }>();

/** Marks the open events that name something a person confirmed as important. It only ever adds `important`: no reading,
 *  count or place in needs_you changes. Returns how many events the byte budget left unchecked. */
function markImportant(db: DatabaseSync, scopeOf: (id: string) => EventScope | undefined, open: (Open & { bytes: number })[], now: number, allowed: number): number {
  const facts = listFacts(db).filter((f) => f.expires_at > now && Object.hasOwn(ROLES, f.role) && ROLES[f.role]!.important);
  if (!facts.length) return 0;
  const stamp = JSON.stringify(facts.map((f) => [f.id, f.confirmed_at, f.expires_at]));
  let cache = labelCaches.get(db);
  if (cache?.stamp !== stamp) labelCaches.set(db, (cache = { stamp, labels: new Map() }));
  let spent = 0, fresh = 0, unchecked = 0;
  for (const i of open) {
    let labels = cache.labels.get(i.event_id);
    if (!labels) {
      if (fresh && spent + i.bytes > allowed) { unchecked++; continue; }
      const ev = scopeOf(i.event_id);
      if (!ev) continue;
      labels = [...new Set(notesFor(ev.body, facts, now).map((n) => ROLES[n.role]!.label))].sort();
      spent += i.bytes; fresh++;
      cache.labels.set(i.event_id, labels);
      if (cache.labels.size > CACHE_MAX) cache.labels.delete(cache.labels.keys().next().value!);
    }
    if (labels.length) i.important = labels;
  }
  return unchecked;
}
const URGENCY: Record<Verdict, number> = { malicious: 3, suspicious: 2, unknown: 1, benign: 0 };
const BAND: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const inert = (s: string) => oneLine(s).replace(/[\\`*_[\]<>|#!]/g, (c) => `\\${c}`);

export function watchBriefing(db: DatabaseSync, scopeOf: (id: string) => EventScope | undefined, o: { now: number; hours?: number; newBytes?: number }): Briefing {
  const hours = Number.isFinite(o.hours) ? Math.min(Math.max(o.hours!, 1), 168) : 24;
  const since = o.now - hours * 3_600_000;
  const count = (sql: string, ...p: number[]) => (db.prepare(sql).get(...p) as { n: number }).n;
  const received = count("SELECT COUNT(*) AS n FROM events WHERE received_at >= ?", since);
  const newest = db.prepare("SELECT e.id, e.hook_id, e.received_at, length(e.body) AS bytes, h.name AS hook FROM events e LEFT JOIN hooks h ON h.id = e.hook_id WHERE e.received_at >= ? ORDER BY e.received_at DESC, e.seq DESC LIMIT ?")
    .all(since, BRIEFING_MAX_EVENTS) as { id: string; hook_id: string; received_at: number; bytes: number | null; hook: string | null }[];
  let cache = caches.get(db);
  if (!cache) caches.set(db, (cache = new Map()));
  const bodyOf = db.prepare("SELECT body FROM events WHERE id = ?");
  const caseOf = db.prepare("SELECT id, status FROM cases WHERE event_id = ? AND status != 'merged' ORDER BY created_at DESC LIMIT 1");
  const runsOf = db.prepare("SELECT COUNT(*) AS n, MAX(unconfirmed = 1 AND checked_at IS NULL) AS unsure FROM runs WHERE event_id = ?");
  // A failed run that was run again is settled: the new run is judged on its own. A person's refusal settles a run; the
  // clock's does not, because nobody saw the question. A call its reply did not confirm is open however the run ended,
  // until a person records that they checked it. That settles this reason only: a failed run stays open.
  const stuckOf = db.prepare("SELECT 1 FROM runs r WHERE r.event_id = ? AND (r.status = 'waiting_approval' OR (r.status = 'failed' AND NOT EXISTS (SELECT 1 FROM dead_letters d WHERE d.run_id = r.id AND d.requeued_run IS NOT NULL)) OR (r.status = 'rejected' AND EXISTS (SELECT 1 FROM approvals a WHERE a.run_id = r.id AND a.decided_by = 'system-timeout')) OR (r.unconfirmed = 1 AND r.checked_at IS NULL)) LIMIT 1");

  const by_verdict: Record<Verdict, number> = { malicious: 0, suspicious: 0, unknown: 0, benign: 0 };
  const open: (Open & { bytes: number })[] = [];
  let read = 0, without = 0, spent = 0, fresh = 0, quiet = 0;
  const allowed = o.newBytes ?? BRIEFING_NEW_BYTES;
  for (const e of newest) {
    let r = cache.get(e.id);
    if (!r) {
      const bytes = e.bytes ?? 0;
      // The first new event is always read, so one event larger than the budget cannot stop the briefing for good.
      if (fresh && spent + bytes > allowed) continue;
      const ev = scopeOf(e.id);
      if (!ev) continue;
      const a = answerFor(ev, (bodyOf.get(e.id) as { body: Uint8Array }).body);
      r = { title: a.title, verdict: a.verdict, severity: a.severity, why: a.why.slice(0, 3), complete: a.complete, simulated: (ev.body as { simulated?: unknown } | null)?.simulated === true };
      spent += bytes; fresh++;
      cache.set(e.id, r);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    }
    read++;
    by_verdict[r.verdict]++;
    const { n: runs, unsure } = runsOf.get(e.id) as { n: number; unsure: number | null };
    if (!runs) without++;
    const c = caseOf.get(e.id) as { id: string; status: string } | undefined;
    // A tick of SANTO's own timer is not news: it needs a person only for what came of it. The hook id is the scheduler's
    // pseudo hook, which no sender can post to.
    if (e.hook_id === "schedule" && !c && !stuckOf.get(e.id)) { quiet++; continue; }
    if (r.verdict !== "benign" && !(c && (c.status === "resolved" || c.status === "closed"))) open.push({ ...r, event_id: e.id, hook: e.hook ?? e.hook_id, received_at: e.received_at, case_id: c?.id ?? null, runs, unconfirmed: !!unsure, bytes: e.bytes ?? 0 });
  }
  open.sort((a, b) => URGENCY[b.verdict] - URGENCY[a.verdict] || BAND[b.severity] - BAND[a.severity] || b.received_at - a.received_at);
  const memory_not_checked = markImportant(db, scopeOf, open, o.now, allowed);
  // Grouping is by what a person would see on the row. Opening or resolving a case on one event changes its case state, so
  // it leaves the group and the rest stay listed: nothing is dismissed by association.
  const groups = new Map<string, BriefingItem>();
  for (const i of open) {
    const key = JSON.stringify([i.hook, i.title, i.verdict, i.severity, i.why, i.complete, i.simulated, i.case_id, i.runs > 0, i.important ?? []]);
    const g = groups.get(key);
    const { bytes: _bytes, ...row } = i;
    if (!g) groups.set(key, { ...row, alike: 0, alike_ids: [] });
    else { g.alike++; g.unconfirmed ||= row.unconfirmed; if (g.alike_ids.length < BRIEFING_ALIKE_IDS) g.alike_ids.push(i.event_id); }
  }
  const rows = [...groups.values()];
  const needs_you = rows.slice(0, BRIEFING_LISTED);
  // CELIA (server/ai/priority.ts) points at what to do first. It adds to the list; it never reorders, drops or lowers it.
  const do_first: FirstItem[] = rankForAttention(rows, o.now).filter((r) => r.focus).slice(0, BRIEFING_DO_FIRST).map((r) => ({ ...r.item, score: r.score, parts: r.parts }));
  const approvals_waiting = count("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'");
  const open_cases = count("SELECT COUNT(*) AS n FROM cases WHERE status NOT IN ('resolved','closed','merged')");
  const not_read = received - read;

  const line = (i: BriefingItem) => `- ${i.verdict.toUpperCase()} / ${i.severity}: ${i.simulated ? "(SIMULATED) " : ""}${inert(i.title)}${i.alike ? ` (and ${i.alike} alike)` : ""} [${inert(i.hook)}, ${i.event_id}${i.case_id ? `, ${i.case_id}` : ", no case"}]${i.unconfirmed ? " (a change not confirmed)" : ""}`;
  const markdown = [
    `### Watch briefing: last ${hours} h`, "",
    received ? `${received} event(s) came in; the offline rules read ${read}: ${by_verdict.malicious} malicious, ${by_verdict.suspicious} suspicious, ${by_verdict.unknown} they cannot call, ${by_verdict.benign} routine.` : "Nothing came in.",
    ...(not_read ? [`**${not_read} event(s) are not in this briefing yet.** Ask again to read more; only the newest ${BRIEFING_MAX_EVENTS} are ever read.`] : []),
    ...(quiet ? [`${quiet} schedule tick(s) left nothing for a person and are not listed.`] : []),
    `${approvals_waiting} approval(s) wait on a person. ${open_cases} case(s) are open.`, "",
    ...(do_first.length ? ["Do first:", ...do_first.map((i) => `${line(i)}: score ${i.score} (${i.parts.map((p) => `${p.reason} +${p.points}`).join("; ")})`), ""] : []),
    "Needs a person first:",
    ...(needs_you.length ? needs_you.map(line) : ["- nothing from what was read"]),
    ...(rows.length > needs_you.length ? [`- and ${rows.length - needs_you.length} more`] : []), "",
    "Read by offline rules (no model, nothing left this machine, nothing was changed or closed). \"Routine\" is not proof.",
  ].join("\n");
  return { since, until: o.now, received, read, not_read, memory_not_checked, by_verdict, without_a_workflow: without, quiet_ticks: quiet, needs_you, needs_you_total: rows.length, needs_you_events: open.length, do_first, approvals_waiting, open_cases, markdown, source: "offline-rules" };
}
