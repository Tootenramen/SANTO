import type { Db } from '../db/db.ts';
import { pj } from '../db/db.ts';

// Shared derivations used by Overview, the Board, the morning report and the assistant.
// Every result carries its basis so the UI can say HOW it was derived.

export function resolveTz(tz: string): string {
  return tz === 'system' ? Intl.DateTimeFormat().resolvedOptions().timeZone : tz;
}

/** UTC ISO range [start, end) for a local calendar day in `tz`. */
export function dayRange(date: string, tz: string): { from: string; to: string } {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  const off = tzOffsetMs(new Date(guess), tz);
  const from = new Date(guess - off);
  const nextGuess = Date.UTC(y, m - 1, d + 1, 0, 0, 0);
  const to = new Date(nextGuess - tzOffsetMs(new Date(nextGuess), tz));
  return { from: from.toISOString(), to: to.toISOString() };
}

export function tzOffsetMs(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

export function localDate(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

export interface NightlyRow { id: string; stamp: string; occurred_at: string; verdict: string | null; passed: number | null; failed: number | null; commit_ref: string | null; folder: string; checks_json: string; report_present: number }

export function latestNightly(db: Db): NightlyRow | undefined {
  return db.get<NightlyRow>("SELECT * FROM harness_runs WHERE kind = 'nightly' ORDER BY stamp DESC LIMIT 1");
}
export function lastGreenNightly(db: Db): NightlyRow | undefined {
  return db.get<NightlyRow>("SELECT * FROM harness_runs WHERE kind = 'nightly' AND verdict = 'GREEN' ORDER BY stamp DESC LIMIT 1");
}

export interface DecisionView {
  id: string; origin: string; question: string; recommendation: string | null; options: string[]; tags: string[]; context: string | null; status: string;
  raisedAt: string | null; ref: Record<string, unknown> | null; answers: Array<{ id: number; at: string; answer: string; rationale: string | null; exported_commit: string | null }>; latestReport: boolean;
}

export function decisions(db: Db, which: 'open' | 'all' = 'all'): DecisionView[] {
  const latest = latestReportStamp(db);
  const rows = db.all<Record<string, unknown>>('SELECT * FROM decisions WHERE present = 1 ORDER BY raised_at DESC, id');
  const out: DecisionView[] = [];
  for (const r of rows) {
    const ref = pj<Record<string, unknown> | null>(r.source_ref_json, null);
    const answers = db.all<DecisionView['answers'][number]>('SELECT id, at, answer, rationale, exported_commit FROM decision_answers WHERE decision_id = ? ORDER BY at', String(r.id));
    const latestReport = r.origin === 'nightly_report' && ref?.stamp === latest;
    const v: DecisionView = {
      id: String(r.id), origin: String(r.origin), question: String(r.question), recommendation: (r.recommendation as string) ?? null, options: pj(r.options_json, []), tags: pj(r.tags_json, []),
      context: (r.context as string) ?? null, status: String(r.status), raisedAt: (r.raised_at as string) ?? null, ref, answers, latestReport,
    };
    const waiting = v.answers.length === 0 && ((v.origin === 'backlog_cd' && v.status === 'open') || (v.origin === 'nightly_report' && latestReport && v.status === 'open') || (v.origin === 'manual' && v.status === 'open'));
    if (which === 'open' && !waiting) continue;
    out.push(v);
  }
  return out;
}

export function latestReportStamp(db: Db): string | null {
  const r = db.get<{ stamp: string }>("SELECT json_extract(source_ref_json, '$.stamp') AS stamp FROM decisions WHERE origin = 'nightly_report' ORDER BY stamp DESC LIMIT 1");
  return r?.stamp ?? null;
}

const STOP = new Set(['project', 'cpp', 'with', 'from', 'that', 'this', 'tools', 'plugins', 'source', 'private', 'public', 'content', 'maps', 'race', 'runtime', 'p19race', 'p19raceruntime', 'the', 'and']);
export function tokens(s: string): Set<string> {
  const spaced = s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  return new Set(spaced.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 4 && !STOP.has(t)));
}

export interface ItemRow { key: string; section_key: string; section_title: string; section_kind: string; ord: number; checked: number; title: string; text: string; cd_open: number; proof: string | null; line_start: number; line_end: number; hashes_json: string; evidence_json: string; dates_json: string; checked_seen_at: string | null; cd: number; cd_answered_on: string | null }

export function orderedItems(db: Db): ItemRow[] {
  return db.all<ItemRow>(`SELECT i.* FROM backlog_items i JOIN backlog_sections s ON s.key = i.section_key WHERE i.present = 1 ORDER BY s.ord, i.ord`);
}

export function blockedReason(text: string): string | null {
  const m = /\b(blocked on [^.\n]+)/i.exec(text);
  return m ? m[1].replace(/\s+/g, ' ') : null;
}

export function nextLine(text: string): string | null {
  const m = /\*\*Next(?: probe)?[^*]*\*\*:?\s*([\s\S]+?)(?:\n\s*\n|\n\s*-\s|\n\s*Evidence:|$)/.exec(text);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 500) : null;
}

export interface ClaimLike { path: string | null; holder: string | null; name: string | null; kind: string; why: string | null; ageMin: number | null }

export function claimMatches(item: { title: string; text: string }, claims: ClaimLike[]): Array<{ claim: ClaimLike; overlap: string[] }> {
  const it = tokens(`${item.title} ${item.text}`);
  const out: Array<{ claim: ClaimLike; overlap: string[] }> = [];
  for (const c of claims) {
    if (!c.path) continue;
    const ct = tokens(`${c.path} ${c.why ?? ''}`);
    const overlap = [...ct].filter((t) => it.has(t));
    if (overlap.length >= 2) out.push({ claim: c, overlap });
  }
  return out;
}

export function deriveColumn(it: ItemRow, claims: ClaimLike[]): { column: string; basis: string } {
  if (it.checked) return { column: 'done', basis: 'BACKLOG.md: [x]' };
  if (it.cd_open) return { column: 'needs_cd', basis: 'BACKLOG.md: open [DIRECTOR]' };
  const b = blockedReason(it.text);
  if (b) return { column: 'blocked', basis: `BACKLOG.md text: "${b}"` };
  const m = claimMatches(it, claims);
  if (m.length) return { column: 'in_progress', basis: `INFERRED: active checkout ${m[0].claim.path} (${m[0].claim.holder}) shares terms ${m[0].overlap.slice(0, 3).join(', ')}` };
  if (/\bPROVEN\b/.test(it.text)) return { column: 'review', basis: 'BACKLOG.md text says PROVEN but the item is not ticked' };
  return { column: 'backlog', basis: 'BACKLOG.md: [ ]' };
}

export function nextSteps(db: Db, claims: ClaimLike[]) {
  const items = orderedItems(db).filter((i) => i.section_kind !== 'done' && !i.checked);
  const out: Array<{ key: string; section: string; title: string; reason: string; next: string | null; line: number; column: string; basis: string; claims: string[] }> = [];
  const skipped: Array<{ key: string; title: string; why: string }> = [];
  for (const it of items) {
    const d = deriveColumn(it, claims);
    if (d.column === 'needs_cd') { skipped.push({ key: it.key, title: it.title, why: 'needs a DIRECTOR decision ([DIRECTOR])' }); continue; }
    if (d.column === 'blocked') { skipped.push({ key: it.key, title: it.title, why: d.basis }); continue; }
    out.push({ key: it.key, section: it.section_key, title: it.title, reason: `First unticked, unblocked item in BACKLOG order (${it.section_key} · ${it.section_title})`, next: nextLine(it.text), line: it.line_start, column: d.column, basis: d.basis, claims: claimMatches(it, claims).map((m) => `${m.claim.path} (${m.claim.holder})`) });
    if (out.length >= 3) break;
  }
  return { steps: out, skipped: skipped.slice(0, 8), rule: 'BACKLOG.md: "Anything in P0 is taken before P1. Within a band, take the top item you can finish and prove." Milestones M1-M5 come first, in the bible §F.3 build order.' };
}

export function milestoneProgress(db: Db) {
  const secs = db.all<{ key: string; kind: string; title: string; status_note: string | null; proof_line: string | null; ord: number }>('SELECT key, kind, title, status_note, proof_line, ord FROM backlog_sections ORDER BY ord');
  return secs.filter((s) => s.kind !== 'other').map((s) => {
    const c = db.get<{ total: number; done: number; cd: number }>('SELECT COUNT(*) AS total, COALESCE(SUM(checked),0) AS done, COALESCE(SUM(cd_open),0) AS cd FROM backlog_items WHERE present = 1 AND section_key = ?', s.key)!;
    return {
      ...s, total: c.total, done: c.done, cdOpen: c.cd, pct: c.total ? Math.round((c.done / c.total) * 100) : null,
      formula: `${c.done} ticked / ${c.total} items in ${s.key}`,
      limitation: 'Counts BACKLOG.md checkboxes only. Items differ in size; a tick is only as good as its proof line. Not a readiness measure.',
    };
  });
}

export function currentMilestone(db: Db) {
  return milestoneProgress(db).find((m) => m.kind === 'milestone' && m.total > m.done) ?? null;
}
