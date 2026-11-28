import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readJson, tailLines, type OttoData, type OttoSnapshot } from './otto.ts';
import { redactText } from '../core/redact.ts';

// THE OPERATION, MADE VISIBLE (VIBE_CODEX.md sec60.4, sec62). Read-only, like otto.ts: nothing here writes into
// the project, into a worker's folder or into ~/.claude. It answers one question for the Director:
// "who is doing what". otto.ts already knows each worker's phase; this file adds everything around it:
//   - the cast: the DIRECTOR, the orchestrator chats, the five category workers, and every subagent any of them started
//   - what the operation itself wrote down: history/<date>.md, CYCLES.md, switch.json, quarantine/, incidents/,
//     GUARD.md, guard_errors.log, the proof files in evidence/
//   - what waits on the DIRECTOR: the FOR THE DIRECTOR section of BACKLOG.md, with each item's recommendation
// Transcripts are read the way claude.ts reads them: tool names, file paths and short redacted excerpts. Never a
// tool result, never hidden reasoning. Every parser below is a pure function over text so it can be tested alone.

// ------------------------------------------------------------------------------------------------ small helpers

const BOM = /^﻿/;
const lines = (text: string): string[] => text.replace(BOM, '').split(/\r?\n/);
const readText = (p: string): string | null => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const clip = (s: string, n: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const excerpt = (s: string | null | undefined, n = 280): string | null => (s && s.trim() ? clip(redactText(s), n) : null);

/** "2026-09-28 03:09:00" or "2026-09-28T03:09:00" (local time, no offset) -> ISO. Null when it is not a date. */
export function localStampToIso(stamp: string | null | undefined): string | null {
  if (!stamp) return null;
  const t = Date.parse(stamp.trim().replace(' ', 'T'));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// ------------------------------------------------------------------------------------------------ history

export type HistoryKind = 'switch' | 'supervisor' | 'launch' | 'death' | 'quarantine' | 'state' | 'ended' | 'autostart' | 'note';
export interface HistoryEntry { at: string; text: string; kind: HistoryKind; category: string | null; meaning: string }

/** The supervisor's one-word states, in the DIRECTOR's words. Used for history lines and for the home page sentences. */
export const STATE_WORDS: Record<string, string> = {
  'session-running': 'working in a session',
  'between-sessions': 'between two sessions',
  'stopped-global': 'stopped, because the machine is off',
  'stopped-category': 'stopped, because this one category is switched off',
  'idle-queue': 'resting, with nothing it is allowed to work on',
  'handoff-retry-wait': 'waiting to retry, because its last session did not write its handoff',
  'failure-backoff': 'waiting to retry after failed sessions',
  'usage-limit-wait': 'waiting, because the plan reported its usage limit',
  'backoff-wait': 'waiting to be relaunched after its driver died',
  quarantined: 'held back after repeated failure',
  'orphan-session': 'running a session whose driver is gone',
  'blocked-config': 'blocked, because its prompt file is missing',
  'launch-failed': 'not launched: the launch itself failed',
  starting: 'starting',
  launched: 'just launched',
  'driver-up': 'up, with a driver state the supervisor does not know',
  'would-launch': 'ready to launch (a dry run, nothing was started)',
};
const stateWords = (s: string): string => STATE_WORDS[s] ?? s;

function classifyHistory(text: string): Pick<HistoryEntry, 'kind' | 'category' | 'meaning'> {
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^ON \(category\) - Tools\\OTTO_STOP_(\w+)/))) return { kind: 'switch', category: m[1], meaning: 'One category was switched back on with the control script.' };
  if (/^ON - /.test(text)) return { kind: 'switch', category: null, meaning: 'The machine was turned ON with the control script. From here the supervisor starts one worker per category.' };
  if ((m = text.match(/^OFF \(category\) - Tools\\OTTO_STOP_(\w+)/))) return { kind: 'switch', category: m[1], meaning: 'One category was switched off with the control script. The others were not touched.' };
  if (/^OFF - /.test(text)) return { kind: 'switch', category: null, meaning: `The machine was turned OFF with the control script${/-Now/.test(text) ? ', and running workers were ended at once' : '. A running session finishes its current step, then stops'}.` };
  if (/^STOP MARKER APPEARED/.test(text)) return { kind: 'switch', category: null, meaning: 'The stop marker file appeared. While it exists the machine is off and nothing is launched.' };
  if (/^STOP MARKER REMOVED/.test(text)) return { kind: 'switch', category: null, meaning: 'The stop marker file is gone, so the machine is on. The supervisor launches any worker that is missing.' };
  if (/^STOP MARKER RESTORED/.test(text)) return { kind: 'switch', category: null, meaning: 'The stop marker vanished without the control script being asked to turn the machine on, so the supervisor put it back. The machine stayed off.' };
  if (/^SUPERVISOR STARTED/.test(text)) return { kind: 'supervisor', category: null, meaning: 'The supervisor started. It is the watcher that relaunches a worker whose process has died.' };
  if (/^SUPERVISOR STOPPING/.test(text)) return { kind: 'supervisor', category: null, meaning: 'The supervisor was asked to stop. Workers that are running carry on, but nothing relaunches them while it is stopped.' };
  if (/^SUPERVISOR EXITED/.test(text)) return { kind: 'supervisor', category: null, meaning: 'The supervisor process ended.' };
  if (/OTTO_SUPERVISOR_STOP created/.test(text)) return { kind: 'supervisor', category: null, meaning: 'Someone asked the supervisor to stop, using the control script.' };
  if (/OTTO_SUPERVISOR_STOP removed/.test(text)) return { kind: 'supervisor', category: null, meaning: 'The supervisor was allowed to run again.' };
  if (/^AUTOSTART INSTALLED/.test(text)) return { kind: 'autostart', category: null, meaning: 'A Windows scheduled task now starts the supervisor when you log on, and checks every 10 minutes that it is still there.' };
  if (/^AUTOSTART REMOVED/.test(text)) return { kind: 'autostart', category: null, meaning: 'The scheduled task was removed. The supervisor no longer starts by itself.' };
  if ((m = text.match(/^LAUNCHED (\S+) driver/))) return { kind: 'launch', category: m[1], meaning: 'The supervisor started this category’s driver: the loop that runs its sessions one after another.' };
  if ((m = text.match(/^LAUNCH FAILED (\S+)/))) return { kind: 'death', category: m[1], meaning: 'The supervisor tried to start this category’s driver and the start itself failed.' };
  if ((m = text.match(/^DRIVER DEAD (\S+)/))) return { kind: 'death', category: m[1], meaning: 'This category’s driver was found dead. The evidence was saved and the supervisor relaunches it after a wait.' };
  if ((m = text.match(/^QUARANTINED (\S+)/))) return { kind: 'quarantine', category: m[1], meaning: 'The supervisor stopped relaunching this category after repeated failure. It stays stopped until you release it.' };
  if ((m = text.match(/^UNQUARANTINED? (?:requested for )?(\S+)/))) return { kind: 'quarantine', category: m[1], meaning: 'This category was released from quarantine and may be launched again.' };
  if ((m = text.match(/^STATE (\S+) : (\S+) -> (\S+)/))) return { kind: 'state', category: m[1], meaning: `It went from ${stateWords(m[2])} to ${stateWords(m[3])}.` };
  if ((m = text.match(/^ENDED (\S+) /))) return { kind: 'ended', category: m[1], meaning: 'A process of this category was ended because the machine was turned off with “off -Now”.' };
  return { kind: 'note', category: null, meaning: '' };
}

/** Saved/otto_orchestrator/history/<date>.md: "- 2026-09-28T01:29:06  SUPERVISOR STARTED pid 7204 (...)". */
export function parseHistory(text: string): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const raw of lines(text)) {
    const m = raw.match(/^-\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\s+(.*)$/);
    if (!m) continue;
    const at = localStampToIso(m[1]);
    if (!at) continue;
    const t = m[2].trim();
    out.push({ at, text: t, ...classifyHistory(t) });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ cycles

export interface CycleEntry {
  at: string; stamp: string; cycle: number; category: string | null; exitCode: number; minutes: number;
  handoffRewritten: boolean; idleDeclared: boolean; text: string; meaning: string;
}

/** CYCLES.md: "- 2026-09-28_0308  cycle 1 [combat]  exit 0  2 min  handoff rewritten  QUEUE IDLE declared". */
export function parseCycles(text: string): CycleEntry[] {
  const out: CycleEntry[] = [];
  for (const raw of lines(text)) {
    const m = raw.match(/^-\s+(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})\s+cycle\s+(\d+)(?:\s+\[([^\]]+)\])?\s+exit\s+(-?\d+)\s+(\d+)\s+min\b\s*(.*)$/);
    if (!m) continue;
    const at = localStampToIso(`${m[1]}T${m[2]}:${m[3]}:00`);
    if (!at) continue;
    const rest = m[8];
    const handoffRewritten = /handoff rewritten/.test(rest) && !/HANDOFF NOT REWRITTEN/.test(rest);
    const idleDeclared = /QUEUE IDLE declared/i.test(rest);
    const exitCode = Number(m[6]);
    const minutes = Number(m[7]);
    const meaning = [
      `Session ${m[4]}${m[5] ? ` of ${m[5]}` : ''} ran for ${minutes} min and ${exitCode === 0 ? 'ended normally' : `ended with an error (exit code ${exitCode})`}.`,
      handoffRewritten ? 'It rewrote its handoff, the note its next session starts from.' : 'It did NOT rewrite its handoff, so its next session starts from an old note.',
      idleDeclared ? 'It declared that nothing in its queue can be done without you.' : '',
    ].filter(Boolean).join(' ');
    out.push({ at, stamp: `${m[1]}_${m[2]}${m[3]}`, cycle: Number(m[4]), category: m[5] ?? null, exitCode, minutes, handoffRewritten, idleDeclared, text: raw.replace(/^-\s+/, '').trim(), meaning });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ guard

export interface GuardRefusal { at: string; who: string; tool: string; reason: string; bySubagent: boolean }

/** GUARD.md: "- 2026-09-28 03:09:00  worker  Bash  <why it was refused>". Fields are separated by two spaces. */
export function parseGuard(text: string): GuardRefusal[] {
  const out: GuardRefusal[] = [];
  for (const raw of lines(text)) {
    const m = raw.match(/^-\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s{2,}(\S+)\s{2,}(\S+)\s{2,}(.*)$/);
    if (!m) continue;
    const at = localStampToIso(m[1]);
    if (!at) continue;
    out.push({ at, who: m[2], tool: m[3], reason: m[4].trim(), bySubagent: m[2].startsWith('subagent') });
  }
  return out;
}

export interface GuardError { at: string; category: string; error: string }

/** guard_errors.log: "2026-09-28 01:38:01  combat  JSONDecodeError('...')". One line per time the guard itself failed. */
export function parseGuardErrors(text: string): GuardError[] {
  const out: GuardError[] = [];
  for (const raw of lines(text)) {
    const m = raw.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s{2,}(\S+)\s{2,}(.*)$/);
    if (!m) continue;
    const at = localStampToIso(m[1]);
    if (at) out.push({ at, category: m[2], error: m[3].trim() });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ subagent log

export interface SubagentLogEntry { at: string; event: 'START' | 'FINISH'; type: string; agentId: string; seconds: number | null; transcript: string | null; summary: string | null }

/** SUBAGENTS.md, written by Tools/otto_subagent_hook.py: one START and one FINISH line per subagent. */
export function parseSubagentLog(text: string): SubagentLogEntry[] {
  const out: SubagentLogEntry[] = [];
  for (const raw of lines(text)) {
    const m = raw.match(/^-\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s+(START|FINISH)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (!m) continue;
    const at = localStampToIso(m[1]);
    if (!at) continue;
    const rest = m[5];
    const secs = rest.match(/^(\d+)s\b/);
    const tx = rest.match(/transcript\s+(.+?\.jsonl)/);
    const bar = rest.indexOf(' | ');
    out.push({
      at, event: m[2] as 'START' | 'FINISH', type: m[3], agentId: m[4], seconds: secs ? Number(secs[1]) : null,
      transcript: tx ? tx[1] : null, summary: bar >= 0 ? excerpt(rest.slice(bar + 3), 240) : null,
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ proof

export interface ProofFile { tool: string; passed: number; failed: number; at: string | null; failing: string[] }

/** First line of a proof file: "otto_selfcheck: 359 passed, 0 failed  (2026-09-28 03:27:46)". */
export function parseProof(text: string): ProofFile | null {
  const all = lines(text);
  const m = (all[0] ?? '').match(/^(\S+):\s+(\d+) passed,\s+(\d+) failed\s+\(([^)]+)\)/);
  if (!m) return null;
  const failing = all.filter((l) => /^FAIL\b/.test(l.trim())).map((l) => clip(l.trim().replace(/^FAIL\s+/, ''), 160)).slice(0, 20);
  return { tool: m[1], passed: Number(m[2]), failed: Number(m[3]), at: localStampToIso(m[4]), failing };
}

export interface Persistence {
  /** the highest level actually proven: 0 none, 1 configured, 2 a controlled launch worked, 3 a real reboot was observed */
  level: 0 | 1 | 2 | 3;
  rebootObserved: boolean;
  levels: Array<{ level: number; what: string; result: string; proven: boolean }>;
  statement: string;
}

/** persistence_test_*.txt: "LEVEL 2 (a controlled launch through the configured mechanism succeeded): True". */
export function parsePersistence(text: string): Persistence {
  const levels: Persistence['levels'] = [];
  for (const raw of lines(text)) {
    const m = raw.match(/LEVEL (\d) \(([^)]*)\):\s*(.*)$/);
    if (!m) continue;
    levels.push({ level: Number(m[1]), what: m[2].trim(), result: m[3].trim(), proven: /^True\b/i.test(m[3].trim()) });
  }
  let level = 0;
  for (const n of [1, 2, 3]) { if (levels.some((l) => l.level === n && l.proven) && level === n - 1) level = n; }
  const rebootObserved = level === 3;
  const statement = rebootObserved
    ? 'Level 3: the supervisor was seen coming back by itself after a real reboot.'
    : level === 2
      ? 'Level 2: the scheduled task was started on purpose and it brought the supervisor up. Nobody has watched it come back after a real reboot, so that part is not proven.'
      : level === 1
        ? 'Level 1: the scheduled task is set up. It has not been shown to start the supervisor.'
        : 'Not proven: no persistence test result was found.';
  return { level: level as 0 | 1 | 2 | 3, rebootObserved, levels, statement };
}

// ------------------------------------------------------------------------------------------------ switch

export interface SwitchEntry { state: 'on' | 'off' | 'unknown'; at: string | null; by: string | null }
export interface SwitchRecord { global: SwitchEntry | null; categories: Array<SwitchEntry & { id: string }>; restored: Array<{ what: string; at: string | null }> }

const switchEntry = (v: unknown): SwitchEntry | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const st = o.state === 'on' || o.state === 'off' ? o.state : 'unknown';
  return { state: st, at: localStampToIso(typeof o.at === 'string' ? o.at : null), by: typeof o.by === 'string' && o.by ? o.by : null };
};

/** Saved/otto_orchestrator/switch.json: who turned the machine (and each category) on or off, and when. */
export function parseSwitch(d: Record<string, unknown> | null): SwitchRecord | null {
  if (!d) return null;
  const cats = d.categories && typeof d.categories === 'object' ? d.categories as Record<string, unknown> : {};
  const categories: SwitchRecord['categories'] = [];
  for (const [id, v] of Object.entries(cats)) { const e = switchEntry(v); if (e) categories.push({ id, ...e }); }
  const restored = (Array.isArray(d.restored) ? d.restored : []).flatMap((r) => {
    if (!r || typeof r !== 'object') return [];
    const o = r as Record<string, unknown>;
    return typeof o.what === 'string' && o.what ? [{ what: o.what, at: localStampToIso(typeof o.at === 'string' ? o.at : null) }] : [];
  });
  return { global: switchEntry(d.global), categories, restored };
}

/** "first seen by the supervisor" is the supervisor's own phrase. This says what it means. */
export function explainSwitchBy(by: string | null): string {
  if (!by) return 'Nobody is recorded.';
  if (/first seen by the supervisor/i.test(by)) return 'Nobody flipped it while the supervisor was watching: this is simply the state the supervisor found when it first looked.';
  if (/a stop marker appeared/i.test(by)) return 'A stop marker file appeared without the control script. It may have been made by hand or by a worker; stopping is always allowed.';
  if (/otto_ctl/i.test(by)) return 'Done with the control script, Tools\\otto_ctl.ps1.';
  return by;
}

// ------------------------------------------------------------------------------------------------ FOR THE DIRECTOR

export interface CdItem {
  id: string; title: string; yourCall: string | null; recommendation: string | null; body: string; line: number;
  group: string | null; closed: boolean; aboutTheMachine: boolean;
}

const ITEM_START = /^(\*\*)?(~~)?(\*\*)?((?:MC|R)\d+[a-z]?(?:-update)?|\d{1,2})[.:](\*\*)?\s+(.*)$/;
const stripMd = (s: string): string => s.replace(/\*\*/g, '').replace(/~~/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();

/**
 * The "FOR THE DIRECTOR" section of BACKLOG.md. Items look like "**MC0. TITLE. Your call: x.** body ... Recommendation: y",
 * "R0b. **Title.** body" or "4. **Title** body"; a body may run over several lines. Returns them in file order.
 */
export function parseForTheCd(backlog: string): { heading: string | null; line: number | null; items: CdItem[] } {
  const all = lines(backlog);
  const start = all.findIndex((l) => /^##\s.*FOR THE DIRECTOR/i.test(l));
  if (start < 0) return { heading: null, line: null, items: [] };
  let end = all.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end < 0) end = all.length;
  const items: Array<{ id: string; first: string; more: string[]; line: number; group: string | null; struck: boolean }> = [];
  let group: string | null = null;
  let cur: (typeof items)[number] | null = null;
  for (let i = start + 1; i < end; i++) {
    const l = all[i];
    const m = l.match(ITEM_START);
    // "**MC0. Title.** body" opens a bold run that the title closes; "**R0g-update:** body" closed it right after the id
    if (m) { cur = { id: m[4], first: `${(m[1] || m[3]) && !m[5] ? '**' : ''}${m[6]}`, more: [], line: i + 1, group, struck: !!m[2] || /^~~/.test(m[6]) }; items.push(cur); continue; }
    if (!l.trim()) { continue; }
    if (/^[A-Z][^.:]{0,140}:$/.test(l.trim()) && !/^\s/.test(l)) { group = l.trim().replace(/:$/, ''); cur = null; continue; }
    if (cur) cur.more.push(l.trim());
  }
  return {
    heading: all[start].replace(/^##\s*/, '').trim(), line: start + 1,
    items: items.map((it) => {
      const whole = [it.first, ...it.more].join(' ');
      // the title is the first bold run; an item that opened with "**ID." closes that run at the next "**"
      const openedBold = it.first.startsWith('**');
      let title: string; let rest: string;
      const src = openedBold ? whole.slice(2) : whole.replace(/^~~/, '');
      if (openedBold) { const e = src.indexOf('**'); title = e >= 0 ? src.slice(0, e) : src; rest = e >= 0 ? src.slice(e + 2) : ''; }
      else {
        const b = src.match(/^\s*(?:~~)?\*\*(.+?)\*\*(.*)$/);
        if (b) { title = b[1]; rest = b[2]; } else { const dot = src.search(/[.?!](\s|$)/); title = dot >= 0 ? src.slice(0, dot + 1) : src; rest = dot >= 0 ? src.slice(dot + 1) : ''; }
      }
      let yourCall: string | null = null;
      const yc = title.match(/^(.*?)\s*Your call:\s*(.+)$/i);
      if (yc) { title = yc[1]; yourCall = stripMd(yc[2]).replace(/\.$/, ''); }
      const rec = whole.match(/Recommend(?:ation)?:\s*(.+)$/i);
      const head = stripMd(`${title} ${rest}`.slice(0, 260));
      const closed = it.struck || (/\b(RESOLVED|SUPERSEDED|STALE|ALREADY DONE)\b/.test(head) && !/\bPARTIALLY (STALE|SUPERSEDED)\b/.test(head));
      return {
        id: it.id, title: clip(stripMd(title).replace(/[.:]$/, ''), 220), yourCall, recommendation: rec ? clip(stripMd(rec[1]), 600) : null,
        body: clip(stripMd(rest.replace(/^\s*[-:]\s*/, '').replace(/\s*Recommend(?:ation)?:\s*.+$/i, '')), 1600), line: it.line, group: it.group, closed, aboutTheMachine: /^MC\d/.test(it.id),
      };
    }),
  };
}

// ------------------------------------------------------------------------------------------------ transcripts

export interface TranscriptSummary {
  path: string; bytes: number; mtimeMs: number; records: number;
  sessionId: string | null; agentId: string | null; title: string | null; agentName: string | null; cwd: string | null;
  entrypoint: string | null; model: string | null; startedAt: string | null; lastAt: string | null;
  firstPrompt: string | null; lastSaid: string | null; lastSaidAt: string | null;
  lastTool: { name: string; target: string | null; at: string | null } | null;
  toolCalls: number; writes: number; commands: number; delegations: number;
  /** the files its edit tools touched, each once, the first 200 */
  writeTargets: string[];
  /** tokens sent to the model with its most recent message: what the context held at that moment */
  contextTokens: number | null;
  /** the last thing in the file is the end of a turn, not a step in the middle of one */
  turnEnded: boolean;
  commitCommandAt: string[];
}

interface Cursor { offset: number; carry: string; s: TranscriptSummary }
const WRITE_TOOLS = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
const SHELL_TOOLS = /^(Bash|PowerShell)$/;
const DELEGATE_TOOLS = /^(Agent|Task|Workflow)$/;
/** "git commit", "git -C <path> commit": git as a command followed by the commit subcommand. Not "type=git.commit". */
export const GIT_COMMIT = /(?:^|[\s;&|(])git(?:\.exe)?(?:\s+-[cC]\s+\S+|\s+--?[\w-]+(?:=\S+)?)*\s+commit\b/;

function blank(path: string): TranscriptSummary {
  return {
    path, bytes: 0, mtimeMs: 0, records: 0, sessionId: null, agentId: null, title: null, agentName: null, cwd: null, entrypoint: null, model: null,
    startedAt: null, lastAt: null, firstPrompt: null, lastSaid: null, lastSaidAt: null, lastTool: null, toolCalls: 0, writes: 0, commands: 0,
    delegations: 0, writeTargets: [], contextTokens: null, turnEnded: false, commitCommandAt: [],
  };
}

/** Fold one transcript record into a summary. Exported for the tests; the reader below feeds it line by line. */
export function foldRecord(s: TranscriptSummary, o: Record<string, unknown>): void {
  s.records++;
  const ts = typeof o.timestamp === 'string' ? o.timestamp : null;
  if (ts) { if (!s.startedAt || ts < s.startedAt) s.startedAt = ts; if (!s.lastAt || ts > s.lastAt) s.lastAt = ts; }
  if (typeof o.sessionId === 'string' && !s.sessionId) s.sessionId = o.sessionId;
  if (typeof o.agentId === 'string' && !s.agentId) s.agentId = o.agentId;
  if (typeof o.cwd === 'string' && !s.cwd) s.cwd = o.cwd;
  if (typeof o.entrypoint === 'string') s.entrypoint = o.entrypoint;
  if (o.type === 'custom-title' && typeof o.customTitle === 'string') s.title = o.customTitle.slice(0, 200);
  if (o.type === 'agent-name' && typeof o.agentName === 'string') s.agentName = o.agentName.slice(0, 200);
  const msg = o.message && typeof o.message === 'object' ? o.message as Record<string, unknown> : null;
  if (!msg) return;
  const content = msg.content;
  if (o.type === 'user') {
    const blocks = Array.isArray(content) ? content as Array<Record<string, unknown>> : [];
    const isResult = blocks.some((b) => b?.type === 'tool_result');
    // a tool result: only whether it ends the turn is read, never what it contains
    if (isResult) { s.turnEnded = o.toolEndsTurn === true; return; }
    const typed = typeof content === 'string' ? content : blocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text as string).join(' ');
    if (typed.trim() && !s.firstPrompt) s.firstPrompt = excerpt(typed.replace(/<\/?pasted_content[^>]*>/g, ' '), 400);
    s.turnEnded = false;
    return;
  }
  if (o.type !== 'assistant') return;
  if (typeof msg.model === 'string' && msg.model !== '<synthetic>') s.model = msg.model;
  const u = msg.usage && typeof msg.usage === 'object' ? msg.usage as Record<string, unknown> : null;
  if (u) {
    const n = (k: string) => (typeof u[k] === 'number' ? u[k] as number : 0);
    const total = n('input_tokens') + n('cache_read_input_tokens') + n('cache_creation_input_tokens');
    if (total > 0) s.contextTokens = total;
  }
  s.turnEnded = msg.stop_reason === 'end_turn';
  for (const b of Array.isArray(content) ? content as Array<Record<string, unknown>> : []) {
    if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) { s.lastSaid = excerpt(b.text, 320); s.lastSaidAt = ts; }
    if (b.type !== 'tool_use' || typeof b.name !== 'string') continue;
    s.toolCalls++;
    const input = b.input && typeof b.input === 'object' ? b.input as Record<string, unknown> : {};
    const target = [input.file_path, input.notebook_path, input.path, input.url].find((x): x is string => typeof x === 'string') ?? null;
    if (WRITE_TOOLS.test(b.name)) { s.writes++; if (target && s.writeTargets.length < 200 && !s.writeTargets.includes(target)) s.writeTargets.push(target); }
    if (DELEGATE_TOOLS.test(b.name)) s.delegations++;
    if (SHELL_TOOLS.test(b.name)) {
      s.commands++;
      if (typeof input.command === 'string' && GIT_COMMIT.test(input.command) && ts) s.commitCommandAt.push(ts);
    }
    s.lastTool = { name: b.name, target, at: ts };
  }
}

/**
 * Reads transcripts incrementally: a file that grew is read from where the last read stopped, so watching a chat
 * that is being written costs the new bytes only. One instance is kept by the server for its whole life.
 */
export class TranscriptReader {
  private cursors = new Map<string, Cursor>();

  summarise(path: string): TranscriptSummary | null {
    let size: number; let mtimeMs: number;
    try { const st = statSync(path); size = st.size; mtimeMs = st.mtimeMs; } catch { this.cursors.delete(path); return null; }
    let c = this.cursors.get(path);
    if (!c || c.offset > size) { c = { offset: 0, carry: '', s: blank(path) }; this.cursors.set(path, c); }
    if (c.offset < size) {
      let fd: number | null = null;
      try {
        fd = openSync(path, 'r');
        while (c.offset < size) {
          const len = Math.min(4 << 20, size - c.offset);
          const buf = Buffer.alloc(len);
          const n = readSync(fd, buf, 0, len, c.offset);
          if (n <= 0) break;
          c.offset += n;
          const parts = (c.carry + buf.subarray(0, n).toString('utf8')).split('\n');
          c.carry = parts.pop() ?? '';
          if (c.carry.length > 64 << 20) c.carry = '';
          for (const line of parts) {
            if (!line.trim()) continue;
            try { foldRecord(c.s, JSON.parse(line) as Record<string, unknown>); } catch { /* a line caught mid-write */ }
          }
        }
      } catch { /* locked for a moment: the next read picks it up */ } finally { if (fd !== null) { try { closeSync(fd); } catch { /* closed */ } } }
    }
    c.s.bytes = size; c.s.mtimeMs = mtimeMs;
    if (c.s.commitCommandAt.length > 40) c.s.commitCommandAt = c.s.commitCommandAt.slice(-40);
    return { ...c.s, lastTool: c.s.lastTool ? { ...c.s.lastTool } : null, commitCommandAt: [...c.s.commitCommandAt], writeTargets: [...c.s.writeTargets] };
  }

  /** Who a chat is, from the first part of its file only. Used to decide which chats are worth reading in full. */
  private heads = new Map<string, { size: number; head: TranscriptSummary }>();
  head(path: string, maxBytes = 128 * 1024): TranscriptSummary | null {
    let size: number;
    try { size = statSync(path).size; } catch { return null; }
    const hit = this.heads.get(path);
    if (hit && (hit.size === size || hit.size >= maxBytes)) return hit.head;
    const s = blank(path);
    let fd: number | null = null;
    try {
      const len = Math.min(size, maxBytes);
      const buf = Buffer.alloc(len);
      fd = openSync(path, 'r');
      readSync(fd, buf, 0, len, 0);
      const parts = buf.toString('utf8').split('\n');
      if (len < size) parts.pop();
      for (const line of parts) { if (line.trim()) { try { foldRecord(s, JSON.parse(line) as Record<string, unknown>); } catch { /* cut line */ } } }
    } catch { return null; } finally { if (fd !== null) { try { closeSync(fd); } catch { /* closed */ } } }
    this.heads.set(path, { size, head: s });
    return s;
  }
}

// ------------------------------------------------------------------------------------------------ subagent files

export interface SubagentFile { agentId: string; path: string; metaPath: string | null; workflowId: string | null; agentType: string | null; description: string | null; phase: string | null }

/** Every agent-*.jsonl under <session>/subagents, however deep, with the .meta.json written beside it. */
export function listSubagentFiles(subagentDir: string): SubagentFile[] {
  const out: SubagentFile[] = [];
  const walk = (dir: string, workflowId: string | null, depth: number): void => {
    if (depth > 5) return;
    let ents: string[];
    try { ents = readdirSync(dir); } catch { return; }
    for (const e of ents) {
      const p = join(dir, e);
      let isDir = false;
      try { isDir = statSync(p).isDirectory(); } catch { continue; }
      if (isDir) { walk(p, /^wf_/.test(e) ? e : workflowId, depth + 1); continue; }
      const m = e.match(/^agent-([A-Za-z0-9]+)\.jsonl$/);
      if (!m) continue;
      const metaPath = join(dir, `agent-${m[1]}.meta.json`);
      const meta = readJson(metaPath);
      out.push({
        agentId: m[1], path: p, metaPath: meta ? metaPath : null, workflowId,
        agentType: typeof meta?.agentType === 'string' ? meta.agentType : null,
        description: typeof meta?.description === 'string' ? meta.description : null,
        phase: typeof meta?.workflowPhase === 'string' ? meta.workflowPhase : null,
      });
    }
  };
  walk(subagentDir, null, 0);
  return out;
}

export interface WorkflowRun {
  id: string; name: string | null; summary: string | null; status: string | null; agentCount: number | null; started: number; finished: number;
  durationMs: number | null; totalTokens: number | null; totalToolCalls: number | null; phases: string[]; finishedAgentIds: string[];
}

/** journal.jsonl of one workflow run: a "started" line and, when it is done, a "result" line per subagent. */
export function parseWorkflowJournal(text: string): { started: string[]; finished: string[]; labels: Map<string, { label: string | null; phase: string | null }> } {
  const started: string[] = []; const finished: string[] = []; const labels = new Map<string, { label: string | null; phase: string | null }>();
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(l) as Record<string, unknown>; } catch { continue; }
    const id = typeof o.agentId === 'string' ? o.agentId : null;
    if (!id) continue;
    if (o.type === 'started') { started.push(id); labels.set(id, { label: typeof o.label === 'string' ? o.label : null, phase: typeof o.phase === 'string' ? o.phase : null }); }
    if (o.type === 'result') finished.push(id);
  }
  return { started, finished, labels };
}

// ------------------------------------------------------------------------------------------------ the cast

export type NodeKind = 'cd' | 'orchestrator' | 'worker' | 'subagent' | 'probe' | 'chat';
/** One word for the node. The web view gives each its own shape and label, so colour is never the only signal. */
export type NodeState = 'you' | 'working' | 'quiet' | 'finished' | 'closed' | 'off' | 'resting' | 'waiting' | 'trouble' | 'idle';

export interface Held { kind: 'lock' | 'checkout'; what: string; why: string | null; ageMin: number | null; stale: boolean }
export interface CommitRef { hash: string; at: string | null; subject: string; basis: string }

export interface CastNode {
  id: string; kind: NodeKind; parent: string | null; group: string | null;
  name: string; who: string; state: NodeState; stateLabel: string; doing: string;
  lastActivityAt: string | null;
  context: { pct: number | null; tokens: number | null; basis: string };
  held: Held[]; heldNote: string;
  lastCommit: CommitRef | null; commitNote: string;
  lastSaid: string | null;
  /** extra facts. "time" is a moment the page writes in the DIRECTOR's own timezone, before the value */
  facts: Array<{ label: string; value: string; time?: string | null }>;
  /** workers only: the id the existing worker detail (live feed, hooks, cycles) is keyed by */
  workerId: string | null;
}

export interface LockItem { kind: string; name: string | null; path: string | null; holder: string | null; why: string | null; ageMin: number | null; stale: boolean }
export interface CommitRow { hash: string; committed_at: string; subject: string }
export interface LiveSession { sessionId: string; alive: boolean; pid: number; name?: string }

const TOOL_WORDS: Array<[RegExp, string]> = [
  [/^Read$/, 'reading a file'], [/^(Grep|Glob)$/, 'searching the files'], [/^(Edit|Write|MultiEdit|NotebookEdit)$/, 'editing a file'],
  [/^(Bash|PowerShell)$/, 'running a command'], [/^(Agent|Task)$/, 'handing work to a subagent'], [/^Workflow$/, 'running a group of subagents'],
  [/^(WebFetch|WebSearch)$/, 'looking something up on the web'], [/^mcp__.*[Bb]rowser/, 'looking at a page in a browser'], [/^SendUserFile$/, 'sending you a file'],
];
export function toolInWords(t: { name: string; target: string | null } | null): string | null {
  if (!t) return null;
  const w = TOOL_WORDS.find(([re]) => re.test(t.name))?.[1] ?? `using the tool “${t.name}”`;
  return t.target && /file/.test(w) ? `${w} (${basename(t.target.replace(/\\/g, '/'))})` : w;
}

const QUIET_AFTER_MS = 3 * 60_000;

/** "It made 18 edits, none of them inside the project": an edit in a throwaway folder is not a change to the game. */
export function editsInWords(s: Pick<TranscriptSummary, 'writes' | 'writeTargets'> | null, root: string): string {
  if (!s || s.writes === 0) return 'It only read: it made no edit.';
  const r = root.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
  const inside = s.writeTargets.filter((p) => p.replace(/\//g, '\\').toLowerCase().startsWith(`${r}\\`)).length;
  const where = inside === 0 ? 'none of them inside the project' : `${inside} of the ${s.writeTargets.length} file${s.writeTargets.length === 1 ? '' : 's'} it touched ${inside === 1 ? 'is' : 'are'} inside the project`;
  return `It made ${s.writes} edit${s.writes === 1 ? '' : 's'} with the edit tools, ${where}.`;
}
const holdsFor = (agent: string | null, locks: LockItem[]): Held[] => (agent ? locks.filter((l) => l.holder === agent) : []).map((l) => ({
  kind: l.kind === 'lock' ? 'lock' as const : 'checkout' as const, what: (l.kind === 'lock' ? l.name : l.path) ?? '(unnamed)', why: l.why, ageMin: l.ageMin, stale: l.stale,
}));

function contextOf(tokens: number | null): CastNode['context'] {
  if (tokens == null) return { pct: null, tokens: null, basis: 'Not recorded: no message in this transcript carries a token count yet.' };
  // A context that already holds more than 200,000 tokens can only be the 1,000,000-token window.
  if (tokens > 200_000) return { pct: Math.min(100, (tokens / 1_000_000) * 100), tokens, basis: 'Tokens sent with its most recent message. The percentage assumes the 1,000,000-token window, which it must have because it already holds more than 200,000.' };
  return { pct: null, tokens, basis: 'Tokens sent with its most recent message. The transcript does not say how large its window is, so no percentage is given.' };
}

/** A commit made within a few minutes after one of the chat's own "git commit" commands. */
export function commitFor(commandAt: string[], commits: CommitRow[]): CommitRef | null {
  for (const at of [...commandAt].reverse()) {
    const t = Date.parse(at);
    const hit = commits.find((c) => { const ct = Date.parse(c.committed_at); return ct >= t - 15_000 && ct <= t + 180_000; });
    if (hit) return { hash: hit.hash, at: hit.committed_at, subject: hit.subject, basis: 'Matched by time: this chat ran a “git commit” command and this commit to the project appeared within three minutes of it.' };
  }
  return null;
}

/** "e9e6d921 2026-09-25 12:03:01 -0500 subject" as the supervisor writes it. */
export function parseCommitLine(line: string | null | undefined): CommitRef | null {
  const m = (line ?? '').match(/^([0-9a-f]{7,40})\s+(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})\s+(.*)$/);
  if (!m) return null;
  const t = Date.parse(`${m[2]}T${m[3]}${m[4]}:${m[5]}`);
  return { hash: m[1], at: Number.isFinite(t) ? new Date(t).toISOString() : null, subject: m[6], basis: 'The newest commit that touches the paths this category owns. Whoever made it, it is where this category’s files last changed.' };
}

export function isUnderTemp(cwd: string | null, folder: string, tmp: string = tmpdir()): boolean {
  const norm = (p: string) => p.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '');
  if (cwd && norm(cwd).startsWith(norm(tmp))) return true;
  return /-AppData-Local-Temp-/i.test(folder);
}

export const looksLikeOrchestrator = (h: Pick<TranscriptSummary, 'firstPrompt' | 'agentName' | 'title'>): boolean =>
  /\bYou are Otto MC\b/i.test(h.firstPrompt ?? '') || /^otto-mc$/i.test(h.agentName ?? '') || /^otto-mc$/i.test(h.title ?? '');

/** One plain sentence for a worker: what it is doing right now, or why it is not doing anything. */
export function workerSentence(w: Pick<OttoSnapshot, 'phase' | 'supervisorState' | 'detail' | 'stopMarker' | 'id' | 'contextPct' | 'idle' | 'driverRunning' | 'live' | 'recentDriverDeaths'>, supervisorRunning: boolean): string {
  const lastSaid = [...w.live].reverse().find((l) => l.kind === 'otto')?.text.replace(/^OTTO:\s*/, '') ?? null;
  const pct = `${Math.round(w.contextPct)}% of its context used`;
  switch (w.phase) {
    case 'quarantined': {
      // the supervisor writes "isolated <when>: <why>. Clear with: ..."; the why is the part worth a sentence
      const why = w.detail?.match(/^isolated [^:]+:\d{2}:\d{2}: (.+?)(?: \(see [^)]*\))?\. Clear with/)?.[1] ?? (w.detail && !/^isolated/.test(w.detail) ? w.detail : 'its driver failed repeatedly');
      return `Held back: ${why}. It stays stopped until you release it with “otto_ctl.ps1 unquarantine ${w.id}”.`;
    }
    case 'work': return `Working (${pct})${lastSaid ? `. It last said: “${clip(lastSaid, 140)}”` : '.'}`;
    case 'verify': return `Checking its own work: it has used ${Math.round(w.contextPct)}% of its context, so it now verifies what it built and writes the note for its next session.`;
    case 'handoff': return `Finishing: it has used ${Math.round(w.contextPct)}% of its context and is writing the note its next session starts from.`;
    case 'resting': return `Resting: it looked at ${w.idle?.examined ?? 'its'} item${w.idle?.examined === 1 ? '' : 's'} and none can be done without you${w.idle?.waitingOn.length ? `. It waits on: ${clip(w.idle.waitingOn.join('; '), 120)}` : ''}.`;
    case 'waiting': return `Waiting before it tries again: ${w.detail ?? stateWords(w.supervisorState ?? '')}.`;
    case 'between': return 'Between two sessions: its driver is up and the next session starts shortly.';
    case 'stopped': return w.stopMarker === 'category'
      ? `Not running, because this one category is switched off (the file Tools\\OTTO_STOP_${w.id} exists).`
      : 'Not running, because the machine is off.';
    default: return supervisorRunning
      ? `Not running: no driver is up for it${w.recentDriverDeaths ? `, after ${w.recentDriverDeaths} driver death${w.recentDriverDeaths === 1 ? '' : 's'} in the last 30 minutes` : ''}. ${w.detail ?? 'The supervisor launches it on its next pass.'}`
      : 'Not running, and the supervisor that would launch it is not running either.';
  }
}

const WORKER_STATE: Record<OttoSnapshot['phase'], { state: NodeState; label: string }> = {
  idle: { state: 'idle', label: 'not running' }, work: { state: 'working', label: 'working' }, verify: { state: 'working', label: 'checking its work' },
  handoff: { state: 'working', label: 'writing its handoff' }, stopped: { state: 'off', label: 'off' }, between: { state: 'waiting', label: 'between sessions' },
  resting: { state: 'resting', label: 'resting' }, waiting: { state: 'waiting', label: 'waiting to retry' }, quarantined: { state: 'trouble', label: 'held back' },
};

export interface OperationInput {
  root: string; claudeHome: string; otto: OttoData; locks: LockItem[]; commits: CommitRow[]; live: LiveSession[];
  reader: TranscriptReader; now?: number; tmp?: string;
  /** how far back a chat that merely used subagents is still listed; orchestrator chats and probes are always listed */
  otherChatDays?: number;
  /** is this session about the project at all? Chats that are not are left out, however many subagents they used. */
  relevant?: (sessionId: string, cwd: string | null) => boolean;
}

export interface ChatGroup { node: CastNode; subagents: CastNode[]; workflows: WorkflowRun[]; folder: string; sessionId: string; transcript: string }

export interface OperationView {
  at: string;
  /** categories named in Tools/otto_categories.json. More than categories.length means the reader has not caught up yet. */
  registered: number;
  machine: {
    on: boolean; markerPresent: boolean; markerPath: string;
    supervisor: { running: boolean; known: boolean; at: string | null; ageSec: number | null; pid: number | null; mode: string | null; intervalSec: number | null; staleAfterSec: number | null };
    sentence: string; watchedProcesses: number; watchLabel: string; buildRunning: boolean;
  };
  categories: Array<{ id: string; label: string; agent: string | null; sentence: string; state: NodeState; stateLabel: string; nodeId: string; lastActivityAt: string | null }>;
  cast: { nodes: CastNode[]; orchestrators: ChatGroup[]; probes: ChatGroup[]; others: ChatGroup[]; counts: { orchestratorChats: number; workers: number; workersWorking: number; subagents: number; subagentsWorking: number; probes: number; otherChats: number } };
  timeline: Array<{ at: string; source: 'history' | 'cycle' | 'commit'; kind: string; category: string | null; text: string; meaning: string; ref: string | null }>;
  switch: { record: SwitchRecord | null; file: string; explain: { global: string } };
  trouble: {
    problems: string[];
    quarantines: Array<{ category: string; at: string | null; reason: string; by: string | null }>;
    incidents: Array<{ folder: string; category: string | null; at: string | null; why: string | null; files: string[] }>;
    guard: Array<{ category: string; total: number; bySubagents: number; recent: GuardRefusal[]; file: string }>;
    guardErrors: { total: number; recent: GuardError[]; file: string };
    count: number;
  };
  waiting: { heading: string | null; items: CdItem[]; open: number; aboutTheMachine: number; others: number; closed: number; file: string };
  proof: {
    selfcheck: (ProofFile & { file: string }) | null; supervisorTest: (ProofFile & { file: string }) | null;
    persistence: (Persistence & { file: string | null }); dir: string;
  };
}

const newest = (dir: string, re: RegExp): string | null => {
  try { return readdirSync(dir).filter((f) => re.test(f)).sort().pop() ?? null; } catch { return null; }
};

function chatDoing(s: TranscriptSummary, alive: boolean, now: number): { state: NodeState; label: string; doing: string } {
  const lastMs = s.mtimeMs || (s.lastAt ? Date.parse(s.lastAt) : 0);
  const quietMs = now - lastMs;
  const step = toolInWords(s.lastTool);
  if (alive && quietMs < QUIET_AFTER_MS) return { state: 'working', label: 'working', doing: `Working. Its most recent step was ${step ?? 'writing a message'}.` };
  if (alive) return { state: 'quiet', label: 'open, quiet', doing: `Open but quiet: it has written nothing for ${humanSpan(quietMs)}. ${s.turnEnded ? 'It finished its turn and is waiting for you.' : 'Its last step did not end a turn, so it may be in a long step or waiting on something.'}` };
  return { state: 'closed', label: 'closed', doing: `Closed: no process is running for it. It last wrote ${humanSpan(quietMs)} ago.` };
}

export function humanSpan(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return `${s} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  if (s < 129_600) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86_400)} days`;
}

function subagentNode(f: SubagentFile, parentId: string, parentSession: string, s: TranscriptSummary | null, finishedIds: Set<string>, parentAlive: boolean, runName: string | null, now: number, root: string): CastNode {
  const lastMs = s?.mtimeMs ?? 0;
  const done = finishedIds.has(f.agentId) || !!s?.turnEnded || !parentAlive || now - lastMs > 30 * 60_000;
  const name = f.description ?? (f.agentType ? `${f.agentType} ${f.agentId.slice(0, 6)}` : `subagent ${f.agentId.slice(0, 6)}`);
  const step = toolInWords(s?.lastTool ?? null);
  const asked = s?.firstPrompt ? s.firstPrompt.replace(/^\[Workflow harness[^\]]*\]\s*/i, '') : null;
  return {
    id: `sub:${parentSession}:${f.agentId}`, kind: 'subagent', parent: parentId, group: runName ?? (f.workflowId ? `workflow run ${f.workflowId}` : null),
    name, who: `A subagent: a helper started by another agent for one task, with its own separate context. Type “${f.agentType ?? 'not recorded'}”${f.phase ? `, in the “${f.phase}” phase of its run` : ''}.`,
    state: done ? 'finished' : 'working', stateLabel: done ? 'finished' : 'working',
    doing: done
      ? `Finished. ${editsInWords(s, root)} ${s ? `It used ${s.toolCalls} tool call${s.toolCalls === 1 ? '' : 's'} over ${s.startedAt && s.lastAt ? humanSpan(Date.parse(s.lastAt) - Date.parse(s.startedAt)) : 'an unknown time'}.` : ''}`.trim()
      : `Working. Its most recent step was ${step ?? 'writing a message'}.`,
    lastActivityAt: s?.lastAt ?? (lastMs ? new Date(lastMs).toISOString() : null),
    context: contextOf(s?.contextTokens ?? null),
    held: [], heldNote: 'A subagent holds no lock or checkout of its own. It may edit only what the agent that started it has checked out.',
    lastCommit: null, commitNote: 'A subagent cannot commit. The agent that started it commits.',
    lastSaid: s?.lastSaid ?? null,
    facts: [
      { label: 'Asked to', value: asked ? clip(asked, 260) : 'not recorded' },
      { label: 'Tool calls (each use of a tool, such as reading one file)', value: String(s?.toolCalls ?? 0) },
      { label: 'Edits made', value: editsInWords(s, root) },
      { label: 'Model', value: s?.model ?? 'not recorded' },
      { label: 'Transcript file', value: f.path },
    ],
    workerId: null,
  };
}

function readChat(i: OperationInput, folder: string, sessionId: string, kind: NodeKind, parent: string | null, now: number): ChatGroup | null {
  const dir = join(i.claudeHome, 'projects', folder);
  const transcript = join(dir, `${sessionId}.jsonl`);
  const s = i.reader.summarise(transcript);
  if (!s) return null;
  const live = i.live.find((l) => l.sessionId === sessionId);
  const alive = !!live?.alive;
  const id = `chat:${sessionId}`;
  const d = chatDoing(s, alive, now);
  const given = (readJson(join(dir, sessionId, 'custom-title.json'))?.customTitle as string | undefined) ?? s.title ?? s.agentName ?? null;
  // a probe launched through the real driver carries a category's name; its folder says what it really was
  const title = kind === 'probe' ? `Probe in ${s.cwd ? basename(s.cwd.replace(/\\/g, '/')) : folder}${given ? ` (ran under the name “${given}”)` : ''}` : given;

  // subagents and the workflow runs that grouped them
  const files = listSubagentFiles(join(dir, sessionId, 'subagents'));
  const runs = new Map<string, WorkflowRun>();
  const finishedIds = new Set<string>();
  for (const wf of new Set(files.map((f) => f.workflowId).filter((x): x is string => !!x))) {
    const j = parseWorkflowJournal(readText(join(dir, sessionId, 'subagents', 'workflows', wf, 'journal.jsonl')) ?? '');
    j.finished.forEach((a) => finishedIds.add(a));
    const info = readJson(join(dir, sessionId, 'workflows', `${wf}.json`));
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    runs.set(wf, {
      id: wf, name: typeof info?.workflowName === 'string' ? info.workflowName : null, summary: typeof info?.summary === 'string' ? clip(info.summary, 240) : null,
      status: typeof info?.status === 'string' ? info.status : null, agentCount: num(info?.agentCount), started: j.started.length, finished: j.finished.length,
      durationMs: num(info?.durationMs), totalTokens: num(info?.totalTokens), totalToolCalls: num(info?.totalToolCalls),
      phases: (Array.isArray(info?.phases) ? info.phases : []).map((p) => (p && typeof p === 'object' && typeof (p as Record<string, unknown>).title === 'string' ? (p as Record<string, string>).title : '')).filter(Boolean),
      finishedAgentIds: j.finished,
    });
  }
  const subagents = files.map((f) => subagentNode(f, id, sessionId, i.reader.summarise(f.path), finishedIds, alive, f.workflowId ? runs.get(f.workflowId)?.name ?? null : null, now, i.root))
    .sort((a, b) => (a.lastActivityAt ?? '').localeCompare(b.lastActivityAt ?? ''));
  const running = subagents.filter((x) => x.state === 'working').length;

  const who = kind === 'orchestrator'
    ? 'An orchestrator chat: a conversation between you and Otto MC, the agent that builds and looks after the machine. It is not one of the five workers and the supervisor does not start or stop it.'
    : kind === 'probe'
      ? 'A probe or test session. It ran in a throwaway folder under the Windows temp directory to check that the machine’s controls hold. It is not a worker and it never touched the project.'
      : 'Another chat on this computer that started subagents. It is not part of the Otto operation.';
  const commit = kind === 'probe' ? null : commitFor(s.commitCommandAt, i.commits);
  const node: CastNode = {
    id, kind, parent, group: null, name: title ?? `chat ${sessionId.slice(0, 8)}`, who,
    state: d.state, stateLabel: d.label,
    doing: subagents.length && running ? `${d.doing} ${running} of its ${subagents.length} subagents ${running === 1 ? 'is' : 'are'} still working.` : d.doing,
    lastActivityAt: s.mtimeMs ? new Date(s.mtimeMs).toISOString() : s.lastAt,
    context: contextOf(s.contextTokens),
    held: kind === 'orchestrator' ? holdsFor('otto-mc', i.locks) : [],
    heldNote: kind === 'orchestrator'
      ? 'Locks and checkouts are taken under the name “otto-mc”, which every orchestrator chat shares, so what is listed belongs to whichever of them took it.'
      : 'Sessions outside the operation do not use the project’s locks.',
    lastCommit: commit,
    commitNote: commit ? '' : kind === 'probe' ? 'A probe works in a throwaway folder and commits nothing to the project.'
      : s.commitCommandAt.length ? 'It ran “git commit”, but no commit to the project was found near those times. It may have committed to another repository, such as Mission Control’s own.' : 'It has not run “git commit”.',
    lastSaid: s.lastSaid,
    facts: [
      { label: 'Started', value: s.startedAt ? '' : 'not recorded', time: s.startedAt },
      { label: 'Working folder', value: s.cwd ?? 'not recorded' },
      { label: 'Process', value: alive ? `running, process id ${live?.pid}` : 'not running' },
      { label: 'Subagents it started', value: subagents.length ? `${subagents.length} (${subagents.length - running} finished, ${running} working)` : 'none' },
      { label: 'Tool calls (each use of a tool, such as reading one file)', value: String(s.toolCalls) },
      { label: 'Edits made', value: editsInWords(s, i.root) },
      { label: 'Model', value: s.model ?? 'not recorded' },
      { label: 'Transcript file', value: `${transcript} (${Math.round(s.bytes / 1024).toLocaleString('en-US')} KB)` },
    ],
    workerId: null,
  };
  return { node, subagents, workflows: [...runs.values()], folder, sessionId, transcript };
}

/** Everything the "who is doing what" view shows, from files alone. */
export function buildOperation(i: OperationInput): OperationView {
  const now = i.now ?? Date.now();
  const tmp = i.tmp ?? tmpdir();
  const orch = join(i.root, 'Saved', 'otto_orchestrator');
  const sessRoot = join(i.root, 'Saved', 'otto_sessions');
  const status = readJson(join(orch, 'status.json'));
  const sup = i.otto.supervisor;
  const markerPath = join(i.root, 'Tools', 'OTTO_STOP');
  const markerPresent = existsSync(markerPath);
  const workers = i.otto.workers.filter((w) => w.id !== '(default)');
  const registry = readJson(join(i.root, 'Tools', 'otto_categories.json'));
  const agentOf = new Map<string, string>();
  for (const c of Array.isArray(registry?.categories) ? registry.categories as Array<Record<string, unknown>> : []) if (typeof c.id === 'string' && typeof c.agent === 'string') agentOf.set(c.id, c.agent);
  const statusWorkers = new Map<string, Record<string, unknown>>();
  for (const w of Array.isArray(status?.workers) ? status.workers as Array<Record<string, unknown>> : []) if (typeof w.id === 'string') statusWorkers.set(w.id, w);
  const supRunning = !!sup && !sup.stale;

  const nodes: CastNode[] = [];
  nodes.push({
    id: 'cd', kind: 'cd', parent: null, group: null, name: 'You', who: 'The Director. You decide what is built, and only you turn the machine on.',
    state: 'you', stateLabel: 'you', doing: 'Everything below answers to you.', lastActivityAt: null,
    context: { pct: null, tokens: null, basis: 'Does not apply to a person.' }, held: [], heldNote: 'Does not apply.', lastCommit: null, commitNote: 'Does not apply.',
    lastSaid: null, facts: [], workerId: null,
  });

  // ---- chats: which folders, which sessions
  const orchestrators: ChatGroup[] = []; const probes: ChatGroup[] = []; const others: ChatGroup[] = [];
  const projects = join(i.claudeHome, 'projects');
  const keepMs = (i.otherChatDays ?? 14) * 86_400_000;
  let folders: string[] = [];
  try { folders = readdirSync(projects); } catch { /* no Claude home: the cast is the workers alone */ }
  const inProject = (_id: string, cwd: string | null): boolean => !!cwd && cwd.replace(/\//g, '\\').toLowerCase().startsWith(i.root.replace(/\//g, '\\').toLowerCase());
  const workerSessionIds = new Set<string>();
  for (const w of workers) { if (w.sessionId) workerSessionIds.add(w.sessionId); }
  // sessions that ran under a category's name in the project itself: each category's own past sessions
  const projectSlug = i.root.replace(/[:\\ ]/g, '-').replace(/_/g, '-');
  const pastSessions = new Map<string, Array<{ path: string; sessionId: string; mtimeMs: number }>>();
  try {
    for (const f of readdirSync(join(projects, projectSlug))) {
      if (!f.endsWith('.jsonl')) continue;
      const p = join(projects, projectSlug, f);
      const name = i.reader.head(p)?.agentName;
      if (!name || !workers.some((w) => w.id === name)) continue;
      try { (pastSessions.get(name) ?? pastSessions.set(name, []).get(name)!).push({ path: p, sessionId: f.replace(/\.jsonl$/, ''), mtimeMs: statSync(p).mtimeMs }); } catch { /* raced */ }
    }
  } catch { /* the project has no transcript folder yet */ }
  for (const list of pastSessions.values()) { list.sort((a, b) => b.mtimeMs - a.mtimeMs); list.forEach((x) => workerSessionIds.add(x.sessionId)); }
  for (const folder of folders) {
    let ents: string[];
    try { ents = readdirSync(join(projects, folder)); } catch { continue; }
    for (const f of ents) {
      if (!f.endsWith('.jsonl')) continue;
      const sessionId = f.replace(/\.jsonl$/, '');
      if (workerSessionIds.has(sessionId)) continue;           // a worker's own session is shown under its worker
      const p = join(projects, folder, f);
      const head = i.reader.head(p);
      if (!head) continue;
      const hasSubagents = existsSync(join(projects, folder, sessionId, 'subagents'));
      const probe = isUnderTemp(head.cwd, folder, tmp);
      const orchestrator = !probe && looksLikeOrchestrator(head);
      if (!orchestrator && !probe && !hasSubagents) continue;
      let mtime = 0;
      try { mtime = statSync(p).mtimeMs; } catch { continue; }
      if (!orchestrator && !probe && (now - mtime > keepMs || !(i.relevant ?? inProject)(sessionId, head.cwd))) continue;
      const g = readChat(i, folder, sessionId, orchestrator ? 'orchestrator' : probe ? 'probe' : 'chat', orchestrator ? 'cd' : null, now);
      if (!g) continue;
      (orchestrator ? orchestrators : probe ? probes : others).push(g);
    }
  }
  const byRecent = (a: ChatGroup, b: ChatGroup) => (b.node.lastActivityAt ?? '').localeCompare(a.node.lastActivityAt ?? '');
  orchestrators.sort(byRecent); probes.sort(byRecent); others.sort(byRecent);
  for (const g of orchestrators) { nodes.push(g.node, ...g.subagents); }

  // ---- the five workers, and what each of them started
  const workerParent = orchestrators[0]?.node.id ?? 'cd';
  const categories: OperationView['categories'] = [];
  for (const w of workers) {
    const sw = statusWorkers.get(w.id) ?? {};
    const agent = agentOf.get(w.id) ?? null;
    const st = WORKER_STATE[w.phase];
    const sentence = workerSentence(w, supRunning);
    const sessDir = join(sessRoot, w.id);
    let lastMs = 0;
    for (const f of ['LIVE.md', 'driver_state.json', 'CYCLES.md']) { try { lastMs = Math.max(lastMs, statSync(join(sessDir, f)).mtimeMs); } catch { /* absent */ } }
    const cycles = parseCycles(readText(join(sessDir, 'CYCLES.md')) ?? '');
    const launches = typeof sw.launches === 'number' ? sw.launches : null;
    const id = `worker:${w.id}`;
    const commit = parseCommitLine(typeof sw.lastCommitInOwnedPaths === 'string' ? sw.lastCommitInOwnedPaths : null);
    const past = pastSessions.get(w.id) ?? [];
    const lastSession = past.length ? i.reader.summarise(past[0].path) : null;
    if (lastSession) lastMs = Math.max(lastMs, lastSession.mtimeMs);
    nodes.push({
      id, kind: 'worker', parent: workerParent, group: null, name: w.label,
      who: `A category worker${agent ? `, agent name “${agent}”` : ''}. It works only on: ${w.focus ?? 'its own category'}`,
      state: st.state, stateLabel: st.label, doing: sentence,
      lastActivityAt: lastMs ? new Date(lastMs).toISOString() : null,
      context: w.sessionId
        ? { pct: w.contextPct, tokens: null, basis: 'Estimated from the size of its transcript file, the same way its own stop rule estimates it (647,000 bytes count as 1%). At 80% it stops building and checks its work; at 95% it hands off.' }
        : { pct: null, tokens: null, basis: 'It has no session right now, so it holds no context.' },
      held: holdsFor(agent, i.locks),
      heldNote: 'A lock is a claim on something only one agent may use at a time (the editor, the build, git). A checkout is a claim on a file or folder it is editing.',
      lastCommit: commit, commitNote: commit ? '' : 'No commit touches the paths this category owns, or the supervisor has not reported one.',
      lastSaid: [...w.live].reverse().find((l) => l.kind === 'otto')?.text.replace(/^OTTO:\s*/, '') ?? lastSession?.lastSaid ?? null,
      facts: [
        { label: 'Launched by the supervisor', value: launches == null ? 'not recorded' : launches === 0 ? 'never' : `${launches} time${launches === 1 ? '' : 's'} since the supervisor started` },
        {
          label: 'Its most recent session on record started',
          time: lastSession?.startedAt ?? null,
          value: lastSession
            ? `It ran for ${lastSession.startedAt && lastSession.lastAt ? humanSpan(Date.parse(lastSession.lastAt) - Date.parse(lastSession.startedAt)) : 'an unknown time'} and made ${lastSession.toolCalls} tool call${lastSession.toolCalls === 1 ? '' : 's'}, ${lastSession.writes === 0 ? 'no edit' : `${lastSession.writes} edit${lastSession.writes === 1 ? '' : 's'}`} and ${lastSession.commitCommandAt.length === 0 ? 'no commit' : `${lastSession.commitCommandAt.length} commit command${lastSession.commitCommandAt.length === 1 ? '' : 's'}`}. ${past.length} session${past.length === 1 ? '' : 's'} ran under this category’s name in all.`
            : 'None: no session has run under this category’s name.',
        },
        { label: 'Sessions finished (one session is one run of Claude, from start to handoff)', value: cycles.length ? `${cycles.length}, the last on ${cycles[cycles.length - 1].stamp.replace('_', ' at ')}` : 'none on record' },
        { label: 'Commands refused by the guard (the rule-checker that keeps each worker in its own files)', value: String(w.guardDenials ?? 0) },
        { label: 'Subagents', value: `${w.subagentsActive ?? 0} working, ${w.subagentsStarted ?? 0} started this session` },
        { label: 'First thing in its queue', value: w.directive ? clip(w.directive, 300) : 'not recorded' },
        { label: 'Its notes and live feed', value: `Saved\\otto_sessions\\${w.id}\\` },
      ],
      workerId: w.id,
    });
    categories.push({ id: w.id, label: w.label, agent, sentence, state: st.state, stateLabel: st.label, nodeId: id, lastActivityAt: lastMs ? new Date(lastMs).toISOString() : null });

    // subagents of its current session, from the transcript folder its driver pinned and from its own log
    const ds = readJson(join(sessDir, 'driver_state.json'));
    const last = ds?.lastSession && typeof ds.lastSession === 'object' ? ds.lastSession as Record<string, unknown> : null;
    const sid = w.sessionId ?? (typeof ds?.sessionId === 'string' && ds.sessionId ? ds.sessionId : typeof last?.sessionId === 'string' ? last.sessionId : past[0]?.sessionId ?? null);
    const log = parseSubagentLog(readText(join(sessDir, 'SUBAGENTS.md')) ?? '');
    const finished = new Set(log.filter((e) => e.event === 'FINISH').map((e) => e.agentId));
    const seen = new Set<string>();
    // a session is alive when its process is seen, or when its driver is up and says a session is running
    const sessionAlive = w.sessionRunning || (w.driverRunning && w.driverState === 'session-running');
    if (sid) {
      const txDir = typeof ds?.transcript === 'string' && ds.transcript ? dirname(ds.transcript) : join(projects, projectSlug);
      for (const f of listSubagentFiles(join(txDir, sid, 'subagents'))) {
        seen.add(f.agentId);
        const typ = log.find((e) => e.agentId === f.agentId)?.type ?? f.agentType;
        nodes.push(subagentNode({ ...f, agentType: typ, description: f.description ?? typ }, id, sid, i.reader.summarise(f.path), finished, sessionAlive, null, now, i.root));
      }
    }
    // a subagent the log knows but whose transcript could not be found is still a member of the cast
    for (const e of log.filter((x) => x.event === 'START' && !seen.has(x.agentId))) {
      const fin = log.find((x) => x.event === 'FINISH' && x.agentId === e.agentId);
      if (!sessionAlive && !fin) continue;
      nodes.push({
        id: `sub:${sid ?? w.id}:${e.agentId}`, kind: 'subagent', parent: id, group: null, name: `${e.type} ${e.agentId.slice(0, 6)}`,
        who: `A subagent of type “${e.type}”: a helper this worker started for one task.`, state: fin ? 'finished' : 'working', stateLabel: fin ? 'finished' : 'working',
        doing: fin ? `Finished after ${fin.seconds ?? '?'} s.${fin.summary ? ` It reported: “${fin.summary}”` : ''}` : 'Working. Its transcript has not been found yet, so its steps cannot be shown.',
        lastActivityAt: (fin ?? e).at, context: contextOf(null), held: [], heldNote: 'A subagent holds no lock or checkout of its own.', lastCommit: null,
        commitNote: 'A subagent cannot commit. The worker that started it commits.', lastSaid: fin?.summary ?? null,
        facts: [{ label: 'Known from', value: `Saved\\otto_sessions\\${w.id}\\SUBAGENTS.md` }], workerId: null,
      });
    }
  }

  // ---- timeline: what the operation wrote down, newest first
  const timeline: OperationView['timeline'] = [];
  try {
    for (const f of readdirSync(join(orch, 'history')).filter((x) => /^\d{4}-\d{2}-\d{2}\.md$/.test(x)).sort().slice(-14)) {
      for (const h of parseHistory(readText(join(orch, 'history', f)) ?? '')) timeline.push({ at: h.at, source: 'history', kind: h.kind, category: h.category, text: h.text, meaning: h.meaning, ref: `Saved\\otto_orchestrator\\history\\${f}` });
    }
  } catch { /* no history yet */ }
  for (const [dir, ref] of [[sessRoot, 'Saved\\otto_sessions\\CYCLES.md'] as const, ...workers.map((w) => [join(sessRoot, w.id), `Saved\\otto_sessions\\${w.id}\\CYCLES.md`] as const)]) {
    for (const c of parseCycles(readText(join(dir, 'CYCLES.md')) ?? '')) timeline.push({ at: c.at, source: 'cycle', kind: c.exitCode === 0 ? 'session-ended' : 'session-failed', category: c.category ?? (dir === sessRoot ? 'the single loop, before categories existed' : basename(dir)), text: c.text, meaning: c.meaning, ref });
  }
  for (const c of i.commits.slice(0, 60)) timeline.push({ at: c.committed_at, source: 'commit', kind: 'commit', category: null, text: `${c.hash.slice(0, 8)} ${c.subject}`, meaning: 'A commit to the project: a saved, named set of changes in git.', ref: c.hash });
  timeline.sort((a, b) => b.at.localeCompare(a.at));

  // ---- trouble
  const quarantines: OperationView['trouble']['quarantines'] = [];
  try {
    for (const f of readdirSync(join(orch, 'quarantine')).filter((x) => x.endsWith('.json'))) {
      const q = readJson(join(orch, 'quarantine', f));
      if (q) quarantines.push({ category: typeof q.category === 'string' ? q.category : f.replace(/\.json$/, ''), at: localStampToIso(typeof q.at === 'string' ? q.at : null), reason: typeof q.reason === 'string' ? q.reason : 'no reason recorded', by: typeof q.by === 'string' ? q.by : null });
    }
  } catch { /* none */ }
  const incidents: OperationView['trouble']['incidents'] = [];
  try {
    for (const d of readdirSync(join(orch, 'incidents')).sort().reverse().slice(0, 30)) {
      const p = join(orch, 'incidents', d);
      try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
      const m = d.match(/^(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})(\d{2})_(.+)$/);
      const why = (readText(join(p, 'WHY.txt')) ?? '').split(/\r?\n/).find((l) => /^reason:/.test(l))?.replace(/^reason:\s*/, '') ?? null;
      let files: string[] = [];
      try { files = readdirSync(p); } catch { /* unreadable */ }
      incidents.push({ folder: `Saved\\otto_orchestrator\\incidents\\${d}`, category: m ? m[5] : null, at: m ? localStampToIso(`${m[1]}T${m[2]}:${m[3]}:${m[4]}`) : null, why, files });
    }
  } catch { /* none */ }
  const guard: OperationView['trouble']['guard'] = [];
  for (const w of workers) {
    const g = parseGuard(readText(join(sessRoot, w.id, 'GUARD.md')) ?? '');
    if (g.length) guard.push({ category: w.id, total: g.length, bySubagents: g.filter((x) => x.bySubagent).length, recent: g.slice(-12).reverse(), file: `Saved\\otto_sessions\\${w.id}\\GUARD.md` });
  }
  const ge = parseGuardErrors(readText(join(orch, 'guard_errors.log')) ?? '');
  const problems = sup?.problems ?? [];

  // ---- waiting on the DIRECTOR
  const cd = parseForTheCd(readText(join(i.root, 'BACKLOG.md')) ?? '');
  const open = cd.items.filter((x) => !x.closed);

  // ---- proof
  const ev = join(orch, 'evidence');
  const proofOf = (re: RegExp): (ProofFile & { file: string }) | null => {
    const f = newest(ev, re);
    const p = f ? parseProof(readText(join(ev, f)) ?? '') : null;
    return f && p ? { ...p, file: `Saved\\otto_orchestrator\\evidence\\${f}` } : null;
  };
  const pf = newest(ev, /^persistence_test_.*\.txt$/);

  const sw = parseSwitch(readJson(join(orch, 'switch.json')));
  const on = !markerPresent;
  const subs = nodes.filter((n) => n.kind === 'subagent');
  return {
    at: new Date(now).toISOString(),
    registered: agentOf.size,
    machine: {
      on, markerPresent, markerPath: 'Tools\\OTTO_STOP',
      supervisor: { running: supRunning, known: !!sup, at: sup?.at ? localStampToIso(sup.at) ?? sup.at : null, ageSec: sup?.ageSec ?? null, pid: sup?.pid ?? null, mode: sup?.mode ?? null, intervalSec: sup?.intervalSec ?? null, staleAfterSec: sup?.staleAfterSec ?? null },
      sentence: on
        ? (supRunning ? 'The machine is ON. The supervisor keeps one worker running for each category that is not switched off or held back.' : 'The machine is ON, but the supervisor is not running, so nothing starts a worker or restarts one that dies.')
        : 'The machine is OFF. The stop marker file exists, and while it does no worker is started. Only “otto_ctl.ps1 on” turns it on.',
      watchedProcesses: i.otto.watchedProcessCount, watchLabel: i.otto.watchLabel, buildRunning: i.otto.buildRunning,
    },
    categories,
    cast: {
      nodes, orchestrators, probes, others,
      counts: {
        // "working" is a session doing something now. A worker that rests or waits has a driver up but is not working.
        orchestratorChats: orchestrators.length, workers: workers.length, workersWorking: nodes.filter((n) => n.kind === 'worker' && n.state === 'working').length,
        subagents: subs.length, subagentsWorking: subs.filter((n) => n.state === 'working').length, probes: probes.length, otherChats: others.length,
      },
    },
    timeline: timeline.slice(0, 250),
    switch: { record: sw, file: 'Saved\\otto_orchestrator\\switch.json', explain: { global: explainSwitchBy(sw?.global?.by ?? null) } },
    trouble: {
      problems, quarantines, incidents, guard,
      guardErrors: { total: ge.length, recent: ge.slice(-8).reverse(), file: 'Saved\\otto_orchestrator\\guard_errors.log' },
      count: problems.length + quarantines.length + incidents.length + ge.length,
    },
    waiting: {
      heading: cd.heading, items: cd.items, open: open.length, aboutTheMachine: open.filter((x) => x.aboutTheMachine).length,
      others: open.filter((x) => !x.aboutTheMachine).length, closed: cd.items.length - open.length, file: 'BACKLOG.md',
    },
    proof: {
      selfcheck: proofOf(/^hook_selfcheck_.*\.txt$/), supervisorTest: proofOf(/^supervisor_test_.*\.txt$/),
      persistence: { ...parsePersistence(pf ? readText(join(ev, pf)) ?? '' : ''), file: pf ? `Saved\\otto_orchestrator\\evidence\\${pf}` : null },
      dir: 'Saved\\otto_orchestrator\\evidence\\',
    },
  };
}

/** What the home page needs, and nothing else. */
export function summariseOperation(v: OperationView) {
  return {
    at: v.at, machine: v.machine, categories: v.categories,
    waiting: { open: v.waiting.open, aboutTheMachine: v.waiting.aboutTheMachine, others: v.waiting.others },
    trouble: v.trouble.count,
    cast: v.cast.counts,
    configured: v.registered > 0 || v.categories.length > 0,
    // just after Mission Control starts, the categories are registered but their state has not been read yet
    warming: v.registered > 0 && v.categories.length === 0,
  };
}

export type OperationSummary = ReturnType<typeof summariseOperation>;

/** tailLines is re-exported so the API layer needs only this module for the operation. */
export { tailLines };
