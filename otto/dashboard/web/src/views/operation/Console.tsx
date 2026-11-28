import { useEffect, useMemo, useRef, useState } from 'react';
import { useApi } from '../../lib/hooks';
import { span } from './types';

// THE CONSOLE: the same screen Tools/otto_mc.ps1 draws in PowerShell (banner, SESSION, context bar, MACHINE, LIVE
// FEED, CYCLES), redrawn as text in the page and given every worker instead of one. It reads /api/otto (the
// snapshot the site already keeps, every ~2 s over SSE) and /api/otto/console (git head, dirty files, locks).
// Colours mirror the script: Otto's words white, tool calls cyan, results grey, green for GREEN, red for failures.
// It reads only. Nothing on it starts or stops anything.

interface LiveLine { at: string; kind: 'otto' | 'tool' | 'result' | 'system'; text: string }
interface Worker {
  id: string; label: string; focus: string | null; stopFilePresent: boolean; stopMarker: 'global' | 'category' | null;
  driverRunning: boolean; sessionRunning: boolean; cycle: number; sessionId: string | null; transcriptBytes: number;
  transcriptAgeSec: number | null; contextPct: number; phase: string; hookBlocks: number | null; hookLastPct: number | null;
  live: LiveLine[]; cycles: string[]; driverState: string | null; supervisorState: string | null; detail: string | null;
  directive: string | null; recentDriverDeaths: number | null; guardDenials: number | null; subagentsActive: number | null;
  subagentsStarted: number | null; idle: { examined: number; waitingOn: string[]; declared: string | null } | null;
}
interface Supervisor { at: string; ageSec: number; stale: boolean; intervalSec: number | null; staleAfterSec: number; pid: number | null; mode: string | null; machineOff: boolean; problems: string[] }
interface Loop { at: string; watchedProcessCount: number; watchLabel: string; buildRunning: boolean; supervisor: Supervisor | null; workers: Worker[] }
interface Lock { key: string; kind: string; name: string | null; path: string | null; holder: string | null; why: string | null; taken: string | null }
interface Machine { at: string; head: string | null; dirty: string[]; dirtyCount: number; locks: Lock[] }

const BANNER = [
  ' ██████╗███████╗ ██████╗███████╗██╗     ██╗ █████╗     ███╗   ███╗ ██████╗',
  '██╔════╝██╔════╝██╔════╝██╔════╝██║     ██║██╔══██╗    ████╗ ████║██╔════╝',
  '██║     █████╗  ██║     █████╗  ██║     ██║███████║    ██╔████╔██║██║     ',
  '██║     ██╔══╝  ██║     ██╔══╝  ██║     ██║██╔══██║    ██║╚██╔╝██║██║     ',
  '╚██████╗███████╗╚██████╗███████╗███████╗██║██║  ██║    ██║ ╚═╝ ██║╚██████╗',
  ' ╚═════╝╚══════╝ ╚═════╝╚══════╝╚══════╝╚═╝╚═╝  ╚═╝    ╚═╝     ╚═╝ ╚═════╝',
];

const PHASE: Record<string, [string, string]> = {
  work: ['WORK', 'g'], verify: ['VERIFY  nightly, soak, stills, then rewrite the handoff', 'y'], handoff: ['HANDOFF / END', 'r'],
  stopped: ['STOPPED', 'r'], between: ['BETWEEN SESSIONS  driver up, no session', 'y'], resting: ['RESTING', 'c'], waiting: ['WAITING', 'y'],
  quarantined: ['QUARANTINED', 'r'], idle: ['IDLE  no driver', 'd'],
};

function statusOf(w: Worker): [string, string] {
  if (w.stopFilePresent) return [`STOPPED (${w.stopMarker === 'global' ? 'Tools\\OTTO_STOP' : 'category stop marker'} present)`, 'r'];
  if (w.sessionRunning) return ['SESSION RUNNING', 'g'];
  if (w.driverRunning) return ['DRIVER UP, between sessions', 'y'];
  return ['idle, no driver', 'd'];
}

const pick = (ws: Worker[]): string =>
  (ws.find((w) => w.sessionRunning) ?? ws.find((w) => w.driverRunning) ?? ws.find((w) => w.live.length > 0) ?? ws[0])?.id ?? '';

function lineClass(kind: LiveLine['kind'], text: string): string {
  if (kind === 'otto') return 'w';
  if (kind === 'tool') return 'c';
  if (/GREEN|PASS/.test(text)) return 'g';
  if (/RED|FAIL|EXCEPTION|error/i.test(text)) return 'r';
  if (kind === 'system' || /SESSION |RESULT|=====/.test(text)) return 'm';
  return 'd';
}

const mb = (b: number) => (b / 1048576).toFixed(1);
const clock = (iso: string | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-GB') : '--:--:--');
const NB = ' ';

function Bar({ pct }: { pct: number }) {
  const n = 48;
  const filled = Math.min(n, Math.round((pct / 100) * n));
  return (
    <span className="cc-bar" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => {
        const p = (i / n) * 100;
        return <i key={i} className={i < filled ? (p >= 95 ? 'r' : p >= 80 ? 'y' : 'g') : 'off'} />;
      })}
    </span>
  );
}

function Rule({ title }: { title: string }) {
  return <div className="cc-rule"><span>{title}</span></div>;
}

export function Console() {
  const { data: loop } = useApi<Loop>('/api/otto', { refreshOn: ['otto'], debounceMs: 800, intervalMs: 3000 });
  const { data: mach } = useApi<Machine>('/api/otto/console', { refreshOn: ['otto', 'lock'], debounceMs: 1500, intervalMs: 6000 });
  const [chosen, setChosen] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const feed = useRef<HTMLDivElement>(null);

  const workers = loop?.workers ?? [];
  const w = useMemo(() => workers.find((x) => x.id === chosen) ?? workers.find((x) => x.id === pick(workers)) ?? null, [workers, chosen]);
  useEffect(() => { const el = feed.current; if (el && follow) el.scrollTop = el.scrollHeight; }, [w?.live, follow]);

  if (!loop || !w) return <section className="cc" aria-label="Otto console" aria-busy="true"><div className="cc-screen"><p className="d">Reading the machine…</p></div></section>;

  const [status, statusTone] = statusOf(w);
  const [phase, phaseTone] = PHASE[w.phase] ?? [w.phase.toUpperCase(), 'd'];
  const sup = loop.supervisor;
  const locks = mach?.locks ?? [];

  return (
    <section className="cc" aria-label="Otto console, the live screen">
      <div className="cc-tabs" role="group" aria-label="Which worker the console shows">
        {workers.map((x) => (
          <button key={x.id} type="button" className={x.id === w.id ? 'is-on' : ''} aria-pressed={x.id === w.id} onClick={() => setChosen(x.id)}>
            <i className={x.sessionRunning ? 'g' : x.driverRunning ? 'y' : 'off'} aria-hidden="true" />
            {x.id === '(default)' ? 'default' : x.id}
          </button>
        ))}
      </div>

      <div className="cc-screen" tabIndex={0} role="region" aria-label="Console screen, scrollable">
        <pre className="cc-banner m" aria-hidden="true">{BANNER.join('\n')}</pre>
        <p className="d cc-sub"><span>PROJECT session loop: work to 80%, verify to 95%, hand off, repeat</span><span className="cc-clock">{clock(loop.at)}</span></p>

        <Rule title="SESSION" />
        <p>status: <b className={statusTone}>{status}</b>   cycle: <b className="w">{w.cycle}</b>   worker: <b className="w">{w.label}</b></p>
        <p>session: <b className="c">{w.sessionId ?? '-'}</b>{w.sessionId ? <span className="d">   (reopen: claude --resume {w.sessionId})</span> : null}</p>
        <p>transcript: {mb(w.transcriptBytes)} MB   last write: {w.transcriptAgeSec == null ? 'never' : `${w.transcriptAgeSec}s ago`}</p>
        <p className="cc-ctx"><span>context <b className="w">{w.contextPct.toFixed(1).padStart(5, NB)}%</b></span><Bar pct={w.contextPct} /></p>
        <p>phase: <b className={phaseTone}>{phase}</b>   hook blocks: {w.hookBlocks == null ? '-' : `${w.hookBlocks}${w.hookLastPct != null ? ` (last ${w.hookLastPct}%)` : ''}`}</p>
        {w.focus ? <p>focus: <span className="w">{w.focus}</span></p> : null}
        {w.driverState ? <p>driver says: <span className="w">{w.driverState}</span></p> : null}
        {w.supervisorState ? <p>supervisor reads it as: <span className="w">{w.supervisorState}</span>{w.detail ? <span className="d">: {w.detail}</span> : null}</p> : null}
        {w.directive ? <p>directive: <span className="d">{w.directive}</span></p> : null}
        <p className="d">
          driver deaths (recent): {w.recentDriverDeaths ?? '-'}   guard refusals: {w.guardDenials ?? '-'}   subagents: {w.subagentsActive ?? '-'} active of {w.subagentsStarted ?? '-'} started
        </p>
        {w.idle ? <p className="y">idle: examined {w.idle.examined}{w.idle.declared ? `, declared "${w.idle.declared}"` : ''}{w.idle.waitingOn.length ? `, waiting on ${w.idle.waitingOn.join(', ')}` : ''}</p> : null}

        <Rule title="SUPERVISOR" />
        {sup ? (
          <>
            <p>watcher: <b className={sup.stale ? 'r' : 'g'}>{sup.stale ? 'NOT RUNNING (status is stale)' : 'RUNNING'}</b>   pid: {sup.pid ?? '-'}   mode: {sup.mode ?? '-'}   machine: <b className={sup.machineOff ? 'r' : 'g'}>{sup.machineOff ? 'OFF' : 'ON'}</b></p>
            <p className="d">last status {span(sup.ageSec)} old (written {clock(sup.at)}); it writes every {sup.intervalSec ?? '?'} s and counts as gone after {sup.staleAfterSec} s</p>
            {sup.problems.map((p, i) => <p key={i} className="r">problem: {p}</p>)}
          </>
        ) : <p className="d">the supervisor has never written a status</p>}

        <Rule title="MACHINE" />
        <p>{loop.watchedProcessCount > 0 ? <b className="y">{loop.watchLabel} x{loop.watchedProcessCount}</b> : <span className="d">{loop.watchLabel} idle</span>}   {loop.buildRunning ? <b className="y">BUILD running</b> : <span className="d">no build</span>}   locks: {locks.length === 0 ? <span className="d">none held</span> : <b className="y">{locks.length} held</b>}</p>
        {locks.slice(0, 8).map((l) => <p key={l.key} className="cc-ind"><span className="c">{l.kind} {l.name ?? l.path ?? l.key}</span> <span className="d">held by {l.holder ?? '?'}{l.why ? `, ${l.why}` : ''}{l.taken ? `, since ${l.taken}` : ''}</span></p>)}
        {locks.length > 8 ? <p className="cc-ind d">… and {locks.length - 8} more</p> : null}
        <p>git: <b className="w">{mach?.head ?? '…'}</b></p>
        <p>dirty: {!mach ? '…' : mach.dirtyCount === 0 ? <b className="g">clean</b> : <b className="y">{mach.dirtyCount} file(s)</b>}</p>
        {mach?.dirty.slice(0, 6).map((d, i) => <p key={i} className="cc-ind d">{d}</p>)}
        {mach && mach.dirtyCount > 6 ? <p className="cc-ind d">… and {mach.dirtyCount - 6} more</p> : null}

        <Rule title="ALL WORKERS" />
        <div className="cc-table">
          {workers.map((x) => {
            const [s, t] = statusOf(x);
            const [p, pt] = PHASE[x.phase] ?? [x.phase, 'd'];
            return (
              <button key={x.id} type="button" className={`cc-row${x.id === w.id ? ' is-on' : ''}`} aria-pressed={x.id === w.id} onClick={() => setChosen(x.id)}>
                <span className="w">{(x.id === '(default)' ? 'default' : x.id).padEnd(20, NB)}</span>
                <span className={t}>{s.split(' (')[0].padEnd(26, NB)}</span>
                <span className={pt}>{p.split('  ')[0].padEnd(15, NB)}</span>
                <span>{x.contextPct.toFixed(0).padStart(3, NB)}%</span>
                <span className="d">cycle {x.cycle}</span>
              </button>
            );
          })}
        </div>

        <Rule title={`LIVE FEED  (${w.live.length} lines, newest last)`} />
        <div className="cc-feed" ref={feed} tabIndex={0} role="region" aria-label="Live feed, scrollable"
          onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24); }}>
          {w.live.length === 0 ? <p className="d">(no live lines yet)</p> : w.live.map((l, i) => (
            <p key={i} className={lineClass(l.kind, l.text)}><span className="cc-t">{l.at}</span> {l.text}</p>
          ))}
        </div>
        {!follow ? <button type="button" className="cc-jump" onClick={() => { setFollow(true); const el = feed.current; if (el) el.scrollTop = el.scrollHeight; }}>jump to newest</button> : null}

        <Rule title="CYCLES" />
        {w.cycles.length === 0 ? <p className="d">(no completed cycles yet)</p> : w.cycles.slice(-6).map((c, i) => <p key={i} className="d">{c}</p>)}
        <p className="d cc-foot">read only. stop: create Tools\OTTO_STOP   status: Tools\otto_ctl.ps1 status   refreshes about every 2 s</p>
      </div>
    </section>
  );
}
