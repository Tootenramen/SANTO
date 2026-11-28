import { useEffect, useRef, useState } from 'react';
import { useApi } from '../../lib/hooks';
import { relTime } from '../../lib/format';
import { LANE_COLORS, Mascot, type Mood } from './Mascot';
import type { NodeState, OperationSummary, OperationView, TimelineEntry } from './types';
import './home-board.css';

// THE HOME BOARD. The first thing on the home page: is the machine on, what each lane is doing, what is waiting on the
// director, how many gates are green, and the feed of what just happened, grouped by lane. It reads only what Mission
// Control already knows (/api/operation, /api/operation/summary and the overview it is handed). It lands light.

interface Milestone { kind: string; done: number; total: number }
interface CostData { present: boolean; sessions: number; input: number; output: number; cacheRead: number; usd: number; priced: boolean; byCategory: Array<{ category: string; sessions: number; input: number; output: number; usd: number }> }
const tok = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(Math.round(n)));
export interface BoardOverview {
  milestones: Milestone[];
  nightly: { passed: number | null; failed: number | null } | null;
}

type Kind = 'run' | 'bad' | 'off' | 'idle' | 'queued';
const TABS = [['feed', 'Feed'], ['waiting', 'Waiting'], ['trouble', 'Trouble'], ['proof', 'Proof'], ['cost', 'Cost']] as const;
type Tab = (typeof TABS)[number][0];

function laneKind(state: NodeState, last: string | null): Kind {
  if (state === 'working') return 'run';
  if (state === 'trouble') return 'bad';
  if (state === 'off' || state === 'closed') return 'off';
  return last ? 'idle' : 'queued';
}

function useCount(target: number, fmt: (n: number) => string = (n) => Math.round(n).toLocaleString()): string {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(target); from.current = target; return; }
    const start = from.current, t0 = performance.now(), dur = 700;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / dur), v = start + (target - start) * (1 - Math.pow(1 - k, 3));
      setShown(v); from.current = v;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return fmt(shown);
}

const pad3 = (n: number) => String(n).padStart(3, '0');
const frac = (a: number, b: number) => (b > 0 ? Math.max(0, Math.min(1, a / b)) : 0);

function badgeFor(e: TimelineEntry): { text: string; tone: '' | 'ok' | 'bad' | 'warn' } {
  if (e.kind === 'session-ended') return { text: 'cycle', tone: 'ok' };
  if (e.kind === 'session-failed') return { text: 'fail', tone: 'bad' };
  if (e.kind === 'commit') return { text: 'commit', tone: 'ok' };
  if (e.kind === 'quarantine') return { text: 'quarantine', tone: 'bad' };
  if (e.kind === 'switch') return { text: 'switch', tone: 'warn' };
  return { text: e.kind.replace(/[-_]/g, ' ').slice(0, 14), tone: '' };
}

export function HomeBoard({ overview }: { overview: BoardOverview | null }) {
  const sum = useApi<OperationSummary>('/api/operation/summary', { refreshOn: ['otto'], debounceMs: 1200, intervalMs: 20_000 });
  const op = useApi<OperationView>('/api/operation', { refreshOn: ['otto'], debounceMs: 1500, intervalMs: 30_000 });
  const boot = useApi<{ projectName: string; projectRoot: string }>('/api/bootstrap');
  const cost = useApi<CostData>('/api/cost', { refreshOn: ['otto'], debounceMs: 2000, intervalMs: 60_000 });
  const registry = useApi<{ lanes: Array<{ id: string; label: string; agent: string | null; focus: string }> }>('/api/lanes');
  const [tab, setTab] = useState<Tab>('feed');
  const [sel, setSel] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => { try { return localStorage.getItem('otto-board-theme') === 'dark' ? 'dark' : 'light'; } catch { return 'light'; } });
  const flip = () => { const n = theme === 'dark' ? 'light' : 'dark'; setTheme(n); try { localStorage.setItem('otto-board-theme', n); } catch { /* storage may be blocked */ } };

  const s = sum.data;
  const o = op.data;
  // the live reader needs a first poll (~30 s after the service starts); until it has answered, the registered lanes
  // are drawn from the registry as "queued", so the board is complete the moment you land
  const live = s?.categories ?? [];
  const cats = live.length ? live : (registry.data?.lanes ?? []).map((l) => ({
    id: l.id, label: l.label, agent: l.agent, sentence: l.focus, state: 'idle' as NodeState, stateLabel: 'queued', nodeId: '', lastActivityAt: null as string | null,
  }));
  const ctxOf = (nodeId: string): number | null => o?.cast.nodes.find((n) => n.id === nodeId)?.context.pct ?? null;

  const ms = overview?.milestones ?? [];
  const done = ms.reduce((a, m) => a + m.done, 0), total = ms.reduce((a, m) => a + m.total, 0);
  const working = s?.cast.workersWorking ?? 0, workers = s?.cast.workers ?? 0;
  const sc = o?.proof.selfcheck ?? null;
  const gPass = sc ? sc.passed : overview?.nightly?.passed ?? 0;
  const gFail = sc ? sc.failed : overview?.nightly?.failed ?? 0;
  const gTot = gPass + gFail;
  const waiting = s?.waiting.open ?? 0;

  const tDone = useCount(done), tWork = useCount(working), tGate = useCount(gPass), tWait = useCount(waiting);
  const project = boot.data?.projectName ?? 'project';

  let pill: { text: string; cls: string } = { text: 'READING THE MACHINE…', cls: 'warn' };
  if (s) {
    if (s.warming) pill = { text: cats.length ? `QUEUED ${pad3(0)}/${pad3(cats.length)} · READING` : 'WARMING UP', cls: 'warn' };
    else if (!s.configured) pill = { text: 'NO LANES REGISTERED', cls: 'warn' };
    else if (!s.machine.on) pill = { text: 'MACHINE OFF', cls: 'bad' };
    else if (!s.machine.supervisor.running) pill = { text: 'ON - SUPERVISOR DOWN', cls: 'warn' };
    else if (working > 0) pill = { text: `RUNNING ${pad3(working)}/${pad3(workers)}`, cls: 'ok' };
    else pill = { text: 'ON - NOTHING RUNNING', cls: 'warn' };
  }

  const timeline = (o?.timeline ?? []).slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 80);
  const known = new Set(cats.map((c) => c.id));
  const groups = [
    ...cats.map((c, i) => ({ id: c.id, label: c.label, color: laneKind(c.state, c.lastActivityAt) === 'bad' ? '#dc2626' : LANE_COLORS[i % LANE_COLORS.length], state: c.stateLabel, agent: c.agent, rows: [] as TimelineEntry[] })),
    { id: '', label: 'The machine', color: '#64748b', state: '', agent: null as string | null, rows: [] as TimelineEntry[] },
  ];
  for (const e of timeline) (groups.find((g) => g.id === e.category && known.has(e.category ?? '')) ?? groups[groups.length - 1]).rows.push(e);
  const shown = groups.filter((g) => (sel ? g.id === sel : true) && (g.rows.length > 0 || cats.some((c) => c.id === g.id)));

  const items = (o?.waiting.items ?? []).filter((i) => !i.closed);
  const trouble: Array<{ text: string; small?: string; tone: 'bad' | 'warn' }> = [
    ...(o?.trouble.problems ?? []).map((p) => ({ text: p, tone: 'bad' as const })),
    ...(o?.trouble.quarantines ?? []).map((q) => ({ text: `${q.category} is quarantined`, small: q.reason, tone: 'bad' as const })),
    ...(o?.trouble.incidents ?? []).map((x) => ({ text: `Incident ${x.folder}${x.category ? ` (${x.category})` : ''}`, small: x.why ?? undefined, tone: 'warn' as const })),
  ];
  const proofs = [o?.proof.selfcheck, o?.proof.supervisorTest].filter((x): x is NonNullable<typeof x> => !!x);

  const counts: Record<Tab, number> = { feed: timeline.length, waiting: items.length, trouble: trouble.length, proof: proofs.length, cost: cost.data?.sessions ?? 0 };

  return (
    <section className="ob" data-ob-theme={theme} aria-label="Factory board">
      <header className="ob-top">
        <div className="ob-logo"><Mascot director /></div>
        <div className="ob-titles">
          <h1 className="ob-title">OTTO <span className="ob-slash">/</span> {project}</h1>
          <div className="ob-sub">{cats.length} lanes / {timeline.length} events / {working} working / {waiting} waiting on the director</div>
        </div>
        <span className={`ob-pill ${pill.cls}`}><i />{pill.text}</span>
        <button type="button" className="ob-themebtn" onClick={flip} aria-label="Toggle the board's dark mode">{theme === 'dark' ? 'LIGHT' : 'DARK'}</button>
      </header>

      <div className="ob-tiles" role="group" aria-label="Factory totals">
        <div className="ob-tile"><div className="ob-k">Tasks done</div><div className="ob-v">{tDone}<small>/ {total}</small></div><div className="ob-bar"><i style={{ width: `${frac(done, total) * 100}%`, background: 'var(--ob-blue)' }} /></div></div>
        <div className="ob-tile"><div className="ob-k">Workers up</div><div className="ob-v">{tWork}<small>/ {workers}</small></div><div className="ob-bar"><i style={{ width: `${frac(working, workers) * 100}%`, background: 'var(--ob-purple)' }} /></div></div>
        <div className="ob-tile"><div className="ob-k">Gates green</div><div className="ob-v">{tGate}<small>/ {gTot || '-'}</small></div><div className="ob-bar"><i style={{ width: `${frac(gPass, gTot) * 100}%`, background: 'var(--ob-pink)' }} /></div></div>
        <div className="ob-tile"><div className="ob-k">Waiting on you</div><div className="ob-v">{tWait}<small>{s ? `${s.waiting.aboutTheMachine} about the machine` : ''}</small></div><div className="ob-bar"><i style={{ width: `${waiting > 0 ? 100 : 0}%`, background: 'var(--ob-orange)' }} /></div></div>
      </div>

      <div className="ob-roster" role="group" aria-label="Lanes">
        <button type="button" className={`ob-who dir ${waiting ? 'bad' : 'run'}${sel === '' ? '' : ''}`} onClick={() => setSel('')} aria-pressed={sel === ''} title="Show every lane">
          <div className="ob-role">Director</div>
          <Mascot director />
          <div className="ob-agent ob-mono">you</div>
          <span className="ob-badge"><i />{waiting ? `${waiting} waiting` : 'routing'}</span>
        </button>
        {cats.map((c, i) => {
          const k = laneKind(c.state, c.lastActivityAt);
          const color = k === 'bad' ? '#dc2626' : LANE_COLORS[i % LANE_COLORS.length];
          const mood: Mood = k === 'bad' ? 'dead' : k === 'run' ? 'awake' : 'sleep';
          const ctx = k === 'run' ? ctxOf(c.nodeId) : null;
          const badge = k === 'queued' ? 'queued' : c.stateLabel;
          return (
            <button key={c.id} type="button" className={`ob-who ${k}${sel === c.id ? ' sel' : ''}`} style={{ ['--c' as string]: color }} onClick={() => setSel(sel === c.id ? '' : c.id)} aria-pressed={sel === c.id} title={c.sentence}>
              <div className="ob-role">{c.label}</div>
              <Mascot shape={i} color={color} mood={mood} />
              <div className="ob-agent ob-mono">{c.agent ?? c.id}</div>
              <span className="ob-badge">{k === 'run' || k === 'bad' ? <i /> : null}{badge}</span>
              {ctx != null ? <div className="ob-ctx"><i style={{ width: `${Math.min(100, ctx)}%` }} /></div> : null}
            </button>
          );
        })}
      </div>

      <div className="ob-term">
        <div className="ob-termbar">
          <span className="ob-lights" aria-hidden><i /><i /><i /></span>
          <span className="ob-path ob-mono">{(boot.data?.projectRoot ?? '').replace(/\\/g, '/')}</span>
          <div className="ob-tabs" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" className="ob-tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}{counts[id] ? <span className="n">{counts[id]}</span> : null}</button>
            ))}
            <a className="ob-tab" href="#/otto" style={{ textDecoration: 'none' }}>Full view</a>
          </div>
        </div>
        <div className="ob-bodywrap"><div className="ob-body ob-mono" role="tabpanel">
          {tab === 'feed' && (
            <>
              {!timeline.length && <div className="ob-hint">No events yet. Lines appear here as workers run: cycles, commits, switches. {s && !s.machine.on ? <>Turn the machine on with <b>otto_ctl.ps1 on</b>.</> : null}</div>}
              {(() => {
                let n = 0, first = true;
                return shown.map((g) => (
                  <div key={g.id || 'machine'}>
                    <div className="ob-sec" style={{ ['--c' as string]: g.color }}>
                      <b>{g.label}</b>
                      {g.state ? <span className="chip">{g.state}</span> : null}
                      <span className="r">{g.rows.length} EVENTS{g.agent ? `  >  ${g.agent}` : ''}</span>
                    </div>
                    {g.rows.map((e, i) => {
                      n++;
                      const b = badgeFor(e);
                      const live = first;
                      first = false;
                      return (
                        <div key={`${e.at}-${i}`} className={`ob-row${live ? ' now' : ''}`} title={e.meaning}>
                          <span className="no">{pad3(n)}</span>
                          <span className="tx">{e.text}<small>{relTime(e.at)} · {e.meaning}</small></span>
                          <span className={`ob-b ${b.tone}`}>{b.text}</span>
                        </div>
                      );
                    })}
                  </div>
                ));
              })()}
            </>
          )}
          {tab === 'waiting' && (items.length ? items.map((it, i) => (
            <a key={it.id} className="ob-row" href="#/decisions" style={{ textDecoration: 'none', color: 'inherit' }}>
              <span className="no">D{i + 1}</span>
              <span className="tx">{it.title}<small>{it.recommendation ? `recommended: ${it.recommendation}` : it.yourCall ?? ''}</small></span>
              <span className="ob-b warn">decide</span>
            </a>
          )) : <div className="ob-empty">Nothing is waiting on the director.</div>)}
          {tab === 'trouble' && (trouble.length ? trouble.map((t, i) => (
            <div key={i} className="ob-row"><span className="no">{pad3(i + 1)}</span><span className="tx">{t.text}{t.small ? <small>{t.small}</small> : null}</span><span className={`ob-b ${t.tone}`}>{t.tone === 'bad' ? 'problem' : 'incident'}</span></div>
          )) : <div className="ob-empty">No problems reported.</div>)}
          {tab === 'proof' && (proofs.length ? proofs.map((p, i) => (
            <div key={p.file} className="ob-row">
              <span className="no">{pad3(i + 1)}</span>
              <span className="tx">{p.tool}: {p.passed} passed, {p.failed} failed<small>{p.at ? relTime(p.at) : 'time unknown'}{p.failing.length ? ` · failing: ${p.failing.slice(0, 3).join('; ')}` : ''}</small></span>
              <span className={`ob-b ${p.failed ? 'bad' : 'ok'}`}>{p.failed ? 'red' : 'green'}</span>
            </div>
          )) : <div className="ob-empty">No proof files yet. Run <b>python Tools/otto_selfcheck.py</b>.</div>)}
          {tab === 'cost' && (!cost.data?.present ? <div className="ob-empty">No cost data yet. <b>Tools/otto_cost.py</b> writes Saved/otto_cost.csv after each cycle.</div> : (
            <>
              <div className="ob-row"><span className="no">ALL</span><span className="tx">{cost.data.sessions} session{cost.data.sessions === 1 ? '' : 's'} · {tok(cost.data.input)} in · {tok(cost.data.output)} out · {tok(cost.data.cacheRead)} cache read<small>{cost.data.priced ? `estimated $${cost.data.usd.toFixed(2)}` : 'unpriced: fill Tools/otto_pricing.json with the models you run'}</small></span><span className={`ob-b ${cost.data.priced ? 'ok' : 'warn'}`}>{cost.data.priced ? `$${cost.data.usd.toFixed(2)}` : 'unpriced'}</span></div>
              {cost.data.byCategory.map((c, i) => (
                <div key={c.category} className="ob-row"><span className="no">{pad3(i + 1)}</span><span className="tx">{c.category}<small>{c.sessions} session{c.sessions === 1 ? '' : 's'} · {tok(c.input)} in · {tok(c.output)} out</small></span><span className="ob-b">{cost.data!.priced ? `$${c.usd.toFixed(2)}` : '-'}</span></div>
              ))}
            </>
          ))}
        </div></div>
        <div className="ob-foot">
          <div className="lab ob-mono">RUN<br />IT</div>
          <div className="cmd ob-mono"><span className="p">$</span>powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 {s && !s.machine.on ? 'on' : 'status'}</div>
          <div className="prog"><span>GATES GREEN</span><div className="ob-bar"><i style={{ width: `${frac(gPass, gTot) * 100}%`, background: 'var(--ob-blue)' }} /></div><span>{gTot ? `${Math.round((100 * gPass) / gTot)}%` : '-'}</span></div>
        </div>
        <div className="ob-meta ob-mono"><span>OTTO / {project}</span><span>{cats.length} LANES / {gTot} GATES / 1 DIRECTOR</span></div>
      </div>
    </section>
  );
}
