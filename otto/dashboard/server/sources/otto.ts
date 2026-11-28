import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Adapter, AppContext } from '../core/ctx.ts';
import type { ProcessMonitor } from '../core/processes.ts';
import type { AppSource } from './app.ts';
import { getProcessCommandLines } from '../core/processes.ts';
import { bus } from '../core/bus.ts';

// Read-only mirror of Tools/otto_mc.ps1's own file reads (VIBE_CODEX.md sec60), extended 2026-09-28 (sec61) to
// N parallel workers, one per entry in Tools/otto_categories.json, plus the original single/default loop (which
// keeps using the shared Tools/NEXT_SESSION_PROMPT.md / Saved/otto_sessions/ root - shown only while it has
// actually run at least once, so an unused legacy slot doesn't clutter the list). Never writes into anything a
// worker owns - watching must never mean interfering. The math here (bytesPerPercent, the 80/95 thresholds) must
// stay identical to Tools/otto_stop_hook.py or the dashboards will disagree about the phase.
//
// SUPERVISED OPERATION (sec62, 2026-09-28). Two files written by the operation itself replace the guesses this
// adapter used to make:
//   Saved/otto_sessions/<id>/driver_state.json   written by the driver: what it is doing, the session id it
//                                                   PINNED for this cycle, the cumulative cycle number
//   Saved/otto_orchestrator/status.json          written by Tools/otto_supervisor.ps1 every pass: whether
//                                                   each driver is alive (a named mutex, not a command-line
//                                                   match), quarantine, driver deaths, guard refusals, subagents
// With them the context bar belongs to the right session (it used to credit the newest transcript in the folder to
// every worker), a driver resting between sessions is no longer shown as "working", and a dead supervisor shows
// as stale instead of frozen-healthy. Without them (the default loop, or an operation older than sec62) every
// original heuristic below still applies unchanged.

const BYTES_PER_PERCENT = 647_000;
const WORK_PCT = 80;
const VERIFY_PCT = 95;
/** The supervisor writes every pass (30 s by default). Older than this and it is not running, whatever its interval. */
const SUPERVISOR_STALE_SEC = 150;
/**
 * How old a status may be before its supervisor counts as gone: three missed passes and a margin, never more than
 * SUPERVISOR_STALE_SEC. With the default 30 s interval that is 100 s. A supervisor tuned to pass every 2 s is
 * called gone after 20 s instead of being believed for two and a half minutes after it stopped.
 */
export function staleAfterSec(intervalSeconds: number | null): number {
  return intervalSeconds && intervalSeconds > 0 ? Math.min(SUPERVISOR_STALE_SEC, Math.max(20, Math.round(intervalSeconds * 3 + 10))) : SUPERVISOR_STALE_SEC;
}
/** A driver rewrites its state at every transition; while a session runs the file legitimately stays old. */
const TAIL_BYTES = 96 * 1024;

export type OttoPhase = 'idle' | 'work' | 'verify' | 'handoff' | 'stopped' | 'between' | 'resting' | 'waiting' | 'quarantined';

export interface OttoLiveLine { at: string; kind: 'otto' | 'tool' | 'result' | 'system'; text: string }

export interface OttoIdle { examined: number; waitingOn: string[]; declared: string | null }

export interface OttoSnapshot {
  id: string;
  label: string;
  focus: string | null;
  at: string;
  stopFilePresent: boolean;
  stopMarker: 'global' | 'category' | null;
  driverRunning: boolean;
  sessionRunning: boolean;
  cycle: number;
  sessionId: string | null;
  transcriptBytes: number;
  transcriptAgeSec: number | null;
  contextPct: number;
  phase: OttoPhase;
  hookBlocks: number | null;
  hookLastPct: number | null;
  live: OttoLiveLine[];
  cycles: string[];
  /** the driver's own word for what it is doing (driver_state.json), null when it has never written one */
  driverState: string | null;
  /** the supervisor's reading of this category and its one-line explanation, null when no supervisor status exists */
  supervisorState: string | null;
  detail: string | null;
  directive: string | null;
  recentDriverDeaths: number | null;
  guardDenials: number | null;
  subagentsActive: number | null;
  subagentsStarted: number | null;
  idle: OttoIdle | null;
}

export interface OttoSupervisor {
  at: string;
  ageSec: number;
  /** true when the status file is older than staleAfterSec: the supervisor is not running */
  stale: boolean;
  /** how often the supervisor says it writes a status, and how old one may be before it counts as gone */
  intervalSec: number | null;
  staleAfterSec: number;
  pid: number | null;
  mode: string | null;
  machineOff: boolean;
  problems: string[];
}

export interface OttoData {
  at: string;
  /** processes of the watched app (Tools/otto_profile.json watch_processes) */
  watchedProcessCount: number;
  watchLabel: string;
  buildRunning: boolean;
  supervisor: OttoSupervisor | null;
  workers: OttoSnapshot[];
}

interface CategoryDef { id: string; agent: string; label: string; focus: string }

export interface DriverState {
  state: string; pid: number | null; sessionId: string | null; cycle: number | null; transcript: string | null;
  updated: string | null; exitReason: string | null; until: string | null;
}

interface SupervisorWorker {
  id: string; state: string; detail: string; driverAlive: boolean; directive: string; recentDriverDeaths: number;
  guardDenials: number; subagentsActive: number; subagentsStarted: number;
}
export interface SupervisorStatus { supervisor: OttoSupervisor; workers: Map<string, SupervisorWorker> }

function parseLiveLine(raw: string): OttoLiveLine {
  const m = raw.match(/^\[(\d{2}:\d{2}:\d{2})\]\s*(.*)$/);
  const at = m ? m[1] : '';
  const text = m ? m[2] : raw;
  let kind: OttoLiveLine['kind'] = 'result';
  if (/^OTTO:/.test(text)) kind = 'otto';
  else if (/^TOOL /.test(text)) kind = 'tool';
  else if (/^(SESSION |RESULT|=====)/.test(text)) kind = 'system';
  return { at, kind, text };
}

/** JSON written by PowerShell or Python, possibly with a BOM, possibly caught mid-write. Never throws. */
export function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    const v: unknown = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
  } catch { return null; }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function readDriverState(sessDir: string): DriverState | null {
  const d = readJson(join(sessDir, 'driver_state.json'));
  if (!d || typeof d.state !== 'string') return null;
  return {
    state: d.state, pid: num(d.pid), sessionId: str(d.sessionId), cycle: num(d.cycle), transcript: str(d.transcript),
    updated: str(d.updated), exitReason: str(d.exitReason), until: str(d.until),
  };
}

/** PowerShell writes local time without an offset ("2026-09-28T01:13:33"); Date parses that as local. */
function ageSecOf(stamp: string | null, nowMs: number, fallbackMtimeMs: number): number {
  const t = stamp ? Date.parse(stamp) : NaN;
  return Math.max(0, Math.round((nowMs - (Number.isFinite(t) ? t : fallbackMtimeMs)) / 1000));
}

export function readSupervisorStatus(root: string, nowMs: number = Date.now()): SupervisorStatus | null {
  const p = join(root, 'Saved', 'otto_orchestrator', 'status.json');
  const d = readJson(p);
  if (!d) return null;
  let mtime = nowMs;
  try { mtime = statSync(p).mtimeMs; } catch { /* raced with the atomic rename */ }
  const ageSec = ageSecOf(str(d.at), nowMs, mtime);
  const workers = new Map<string, SupervisorWorker>();
  for (const w of Array.isArray(d.workers) ? d.workers as Array<Record<string, unknown>> : []) {
    const id = str(w.id);
    if (!id) continue;
    workers.set(id, {
      id, state: str(w.state) ?? '', detail: str(w.detail) ?? '', driverAlive: w.driverAlive === true,
      directive: str(w.directive) ?? '', recentDriverDeaths: num(w.recentDriverDeaths) ?? 0,
      guardDenials: num(w.guardDenials) ?? 0, subagentsActive: num(w.subagentsActive) ?? 0, subagentsStarted: num(w.subagentsStarted) ?? 0,
    });
  }
  // a one-shot reading ("single pass", "dry-run") is a true picture of that moment but nobody is keeping it fresh
  const mode = str(d.mode);
  const intervalSec = num(d.intervalSeconds);
  const staleAfter = staleAfterSec(intervalSec);
  return {
    supervisor: {
      at: str(d.at) ?? new Date(mtime).toISOString(), ageSec, stale: ageSec > staleAfter || mode !== 'running', intervalSec, staleAfterSec: staleAfter,
      pid: num(d.supervisorPid), mode, machineOff: d.globalStop === true,
      problems: (Array.isArray(d.problems) ? d.problems : []).filter((x): x is string => typeof x === 'string'),
    },
    workers,
  };
}

export interface PhaseInput {
  contextPct: number; sessionRunning: boolean; driverRunning: boolean; stopFilePresent: boolean;
  driverState: string | null; supervisorState: string | null;
}

/** One word for the card. Order matters: what is true of the process outranks what a marker implies. */
export function derivePhase(i: PhaseInput): OttoPhase {
  const byContext = (): OttoPhase => (i.contextPct >= VERIFY_PCT ? 'handoff' : i.contextPct >= WORK_PCT ? 'verify' : 'work');
  if (i.supervisorState === 'quarantined') return 'quarantined';
  if (i.driverRunning && i.driverState) {
    switch (i.driverState) {
      case 'session-running': return byContext();
      case 'idle-queue': return 'resting';
      case 'handoff-retry-wait': case 'failure-backoff': case 'usage-limit-wait': return 'waiting';
      case 'between-sessions': case 'starting': return 'between';
      default: break;
    }
  }
  if (i.sessionRunning) return byContext();
  if (i.stopFilePresent) return 'stopped';
  if (i.driverRunning) return i.driverState ? 'between' : byContext();
  return 'idle';
}

/** The last lines of an append-only file without reading all of it (LIVE.md passes 800 KB and never rotates). */
export function tailLines(path: string, maxLines: number, maxBytes: number = TAIL_BYTES): string[] {
  let fd: number | null = null;
  try {
    const size = statSync(path).size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    fd = openSync(path, 'r');
    readSync(fd, buf, 0, len, size - len);
    let text = buf.toString('utf8');
    if (len < size) text = text.slice(text.indexOf('\n') + 1);   // the first line is probably cut in half
    return text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim().length > 0).slice(-maxLines);
  } catch { return []; } finally { if (fd !== null) { try { closeSync(fd); } catch { /* already closed */ } } }
}

export function readIdle(sessDir: string): OttoIdle | null {
  const d = readJson(join(sessDir, 'QUEUE_IDLE.json'));
  if (!d) return null;
  return {
    examined: Array.isArray(d.examined) ? d.examined.length : 0,
    waitingOn: (Array.isArray(d.waiting_on) ? d.waiting_on : []).filter((x): x is string => typeof x === 'string'),
    declared: str(d.declared),
  };
}

export class OttoSource implements Adapter {
  id = 'otto';
  private root: string;
  private toolsDir: string;
  private transcriptDir: string;
  private timer: NodeJS.Timeout | null = null;
  private ctx: AppContext;
  private procs: ProcessMonitor;
  current: OttoData;

  private app: AppSource;
  constructor(ctx: AppContext, procs: ProcessMonitor, app: AppSource) {
    this.ctx = ctx;
    this.procs = procs;
    this.app = app;
    this.root = ctx.config.project.root;
    this.toolsDir = join(this.root, 'Tools');
    // mirrors otto_mc.ps1: ($root -replace '[:\\ ]','-').Replace('_','-')
    const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
    const slug = this.root.replace(/[:\\ ]/g, '-').replace(/_/g, '-');
    this.transcriptDir = join(home, '.claude', 'projects', slug);
    this.current = { at: new Date().toISOString(), watchedProcessCount: 0, watchLabel: 'app', buildRunning: false, supervisor: null, workers: [] };
    ctx.sources.register('otto', 'otto', 'Otto session loop(s)',
      'Read-only mirror of Tools/otto_mc.ps1 and Tools/otto_categories.json (VIBE_CODEX.md sec60-62): each ' +
      "worker's own Saved/otto_sessions/<id>/{LIVE.md,CYCLES.md,hook_state.json,driver_state.json,QUEUE_IDLE.json}, " +
      'Tools/OTTO_STOP(_<id>), the transcript its driver pinned (--session-id), the supervisor status in ' +
      'Saved/otto_orchestrator/status.json, and process names/command-lines for claude.exe and otto_loop.ps1. ' +
      'Never writes into anything a worker owns.');
  }

  private categories(): CategoryDef[] {
    const p = join(this.toolsDir, 'otto_categories.json');
    if (!existsSync(p)) return [];
    try {
      const d = JSON.parse(readFileSync(p, 'utf8'));
      return (d.categories ?? []).map((c: Record<string, string>) => ({ id: c.id, agent: c.agent, label: c.label, focus: c.focus }));
    } catch { return []; }
  }

  async start(): Promise<void> {
    await this.poll();
    this.timer = setInterval(() => void this.poll(), 2000);
  }
  async stop(): Promise<void> { if (this.timer) clearInterval(this.timer); }

  snapshot(): OttoData { return this.current; }

  private async poll(): Promise<void> {
    try {
      const claudeCandidates = this.procs.byName(/^claude\.exe$/i);
      const psCandidates = this.procs.byName(/^(powershell|pwsh)\.exe$/i);
      const candidatePids = [...claudeCandidates, ...psCandidates].map((p) => p.pid);
      const cmdLines = candidatePids.length ? await getProcessCommandLines(candidatePids) : new Map<number, string>();
      const runningClaudeCmds = claudeCandidates
        .map((p) => cmdLines.get(p.pid) ?? '')
        .filter((c) => /-p\b/.test(c) && /dangerously-skip-permissions/.test(c));
      const runningDriverCmds = psCandidates.map((p) => cmdLines.get(p.pid) ?? '').filter((c) => /otto_loop/i.test(c));
      const globalStop = existsSync(join(this.toolsDir, 'OTTO_STOP'));
      const supervised = readSupervisorStatus(this.root);

      const cats = this.categories();
      const legacySessDir = join(this.root, 'Saved', 'otto_sessions');
      const legacyEverRan = existsSync(join(legacySessDir, 'CYCLES.md')) || existsSync(join(legacySessDir, 'LIVE.md'));

      const workerDefs: Array<{ id: string; label: string; focus: string | null; sessDir: string; catFlag: string | null }> = [
        ...(legacyEverRan ? [{ id: '(default)', label: 'Default loop', focus: null, sessDir: legacySessDir, catFlag: null }] : []),
        ...cats.map((c) => ({ id: c.id, label: c.label, focus: c.focus, sessDir: join(legacySessDir, c.id), catFlag: c.id })),
      ];

      const workers = workerDefs.map((w) => this.pollWorker(w, runningClaudeCmds, runningDriverCmds, globalStop, supervised));

      this.current = {
        at: new Date().toISOString(),
        watchedProcessCount: this.app.state.pids.length,
        watchLabel: this.app.state.label,
        buildRunning: this.app.state.building > 0,
        supervisor: supervised?.supervisor ?? null,
        workers,
      };
      const activeCount = workers.filter((w) => w.driverRunning || w.sessionRunning).length;
      const sup = supervised ? (supervised.supervisor.stale ? ', supervisor not running' : ', supervisor running') : '';
      this.ctx.sources.success('otto', `${activeCount}/${workers.length} worker(s) active${sup}`, workers.length);
      bus.publish('otto', this.current);
    } catch (e) {
      this.ctx.sources.set('otto', 'error', null, (e as Error).message);
    }
  }

  private pollWorker(
    w: { id: string; label: string; focus: string | null; sessDir: string; catFlag: string | null },
    runningClaudeCmds: string[], runningDriverCmds: string[], globalStop: boolean, supervised: SupervisorStatus | null,
  ): OttoSnapshot {
    // The claude.exe -p process is matched by --name (a REAL CLI flag, passed by otto_loop.ps1 as the category
    // id, or "default" for the un-categorized loop) - -Category itself is a PowerShell-only param and never
    // appears on the child claude.exe's own command line, so it can only identify the DRIVER (powershell.exe).
    const workerName = w.catFlag ?? 'default';
    const nameFlag = new RegExp(`--name\\s+"?${workerName}"?(\\s|$)`, 'i');
    const catFlag = w.catFlag ? new RegExp(`-Category[\\s:]+["']?${w.catFlag}["']?(\\s|$)`, 'i') : null;
    const sessionRunning = runningClaudeCmds.some((c) => nameFlag.test(c));
    const driverByCommandLine = catFlag ? runningDriverCmds.some((c) => catFlag.test(c)) : runningDriverCmds.some((c) => !/-Category/i.test(c));
    const categoryStop = w.catFlag ? existsSync(join(this.toolsDir, `OTTO_STOP_${w.catFlag}`)) : false;
    const stopFilePresent = globalStop || categoryStop;

    const ds = w.catFlag ? readDriverState(w.sessDir) : null;
    const sw = w.catFlag && supervised ? supervised.workers.get(w.catFlag) ?? null : null;
    // the supervisor knows a driver is alive from its mutex; trust that while the supervisor itself is fresh
    const driverRunning = sw && supervised && !supervised.supervisor.stale ? sw.driverAlive || driverByCommandLine : driverByCommandLine;

    let sessionId: string | null = null, transcriptBytes = 0, transcriptAgeSec: number | null = null;
    const pinned = ds?.sessionId && (ds.state === 'session-running' || sessionRunning) ? ds.sessionId : null;
    if (pinned) {
      // the driver chose this session id before it launched claude: no guessing
      sessionId = pinned;
      const tp = ds?.transcript && existsSync(ds.transcript) ? ds.transcript : join(this.transcriptDir, `${pinned}.jsonl`);
      try { const st = statSync(tp); transcriptBytes = st.size; transcriptAgeSec = Math.round((Date.now() - st.mtimeMs) / 1000); } catch { /* not created yet */ }
    } else if (!ds && existsSync(this.transcriptDir)) {
      const files = readdirSync(this.transcriptDir).filter((f) => f.endsWith('.jsonl'));
      let newest: { name: string; mtime: number; size: number } | null = null;
      for (const f of files) {
        try { const st = statSync(join(this.transcriptDir, f)); if (!newest || st.mtimeMs > newest.mtime) newest = { name: f, mtime: st.mtimeMs, size: st.size }; } catch { /* raced with a write */ }
      }
      // best-effort attribution for a loop that writes no driver_state.json (the default loop): the worker whose
      // own cycle most recently touched its LIVE.md is credited with the newest transcript.
      const livePath = join(w.sessDir, 'LIVE.md');
      const liveAge = existsSync(livePath) ? Date.now() - statSync(livePath).mtimeMs : Infinity;
      if (newest && liveAge < 30_000) {
        sessionId = newest.name.replace(/\.jsonl$/, '');
        transcriptBytes = newest.size;
        transcriptAgeSec = Math.round((Date.now() - newest.mtime) / 1000);
      }
    }
    const contextPct = transcriptBytes / BYTES_PER_PERCENT;
    const phase = derivePhase({ contextPct, sessionRunning, driverRunning, stopFilePresent, driverState: ds?.state ?? null, supervisorState: sw?.state ?? null });

    const cyclesPath = join(w.sessDir, 'CYCLES.md');
    let cycles: string[] = [];
    let cycle = sessionRunning ? 1 : 0;
    if (existsSync(cyclesPath)) {
      cycles = readFileSync(cyclesPath, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
      const last = cycles[cycles.length - 1];
      const m = last?.match(/cycle (\d+)/);
      if (m) cycle = Number(m[1]) + (sessionRunning ? 1 : 0);
    }
    // the driver numbers cycles cumulatively across its own restarts; its number is the true one
    if (ds?.cycle != null && (ds.state === 'session-running' || cycles.length === 0)) cycle = ds.cycle;

    let hookBlocks: number | null = null, hookLastPct: number | null = null;
    const hookStatePath = w.catFlag ? join(w.sessDir, 'hook_state.json') : join(this.root, 'Saved', 'otto_hook_state.json');
    const hs = readJson(hookStatePath);
    if (hs) {
      hookBlocks = hs.session === sessionId ? num(hs.blocks) : 0;
      hookLastPct = hs.session === sessionId ? num(hs.last_pct) : null;
    }

    const live = tailLines(join(w.sessDir, 'LIVE.md'), 40).map(parseLiveLine);

    return {
      id: w.id, label: w.label, focus: w.focus, at: new Date().toISOString(), stopFilePresent,
      stopMarker: globalStop ? 'global' : categoryStop ? 'category' : null, driverRunning,
      sessionRunning, cycle, sessionId, transcriptBytes, transcriptAgeSec, contextPct, phase, hookBlocks,
      hookLastPct, live, cycles: cycles.slice(-3),
      driverState: ds?.state ?? null, supervisorState: sw?.state ?? null, detail: sw?.detail || null,
      directive: sw?.directive || null, recentDriverDeaths: sw ? sw.recentDriverDeaths : null,
      guardDenials: sw ? sw.guardDenials : null, subagentsActive: sw ? sw.subagentsActive : null,
      subagentsStarted: sw ? sw.subagentsStarted : null, idle: w.catFlag ? readIdle(w.sessDir) : null,
    };
  }
}
