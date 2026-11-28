import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bug, ChevronLeft, ChevronRight, Gavel, GitBranch, HardDrive, ImageOff, Lock, Minus, Plug, Plus, Printer, Volume2, Zap } from 'lucide-react';
import { useApi, setParam, navigate } from '../lib/hooks';
import { ArrowDisc, Badge, Button, ErrorState, Skeleton, Time, cx } from '../components/ui';
import type { ApiEvent } from '../components/events';
import { fmtNum, relTime, short } from '../lib/format';
import { HomeBoard } from './operation/HomeBoard';

interface Overview {
  since: string; sinceCounts: Array<{ type: string; n: number }>; highlights: ApiEvent[];
  active: { app: { running: boolean; pids: number[]; since: string | null; memKb: number; building: number; label: string; watching: string[]; configured: boolean }; sessions: Array<{ pid: number; sessionId: string; name: string; startedAt: string; lastWrite: string | null; relevant: boolean; entrypoint: string }>; locks: Array<{ key: string; kind: string; name: string | null; path: string | null; holder: string | null; why: string | null; ageMin: number | null; stale: boolean }>; claimsNotOnBacklog: string[] };
  attention: Array<{ kind: string; severity: string; title: string; detail: string; link: string; basis: string }>;
  next: { steps: Array<{ key: string; section: string; title: string; reason: string; next: string | null; line: number; column: string; basis: string; claims: string[] }>; skipped: Array<{ key: string; title: string; why: string }>; rule: string };
  nightly: { id: string; stamp: string; verdict: string | null; passed: number | null; failed: number | null; commit_ref: string | null; occurred_at: string; checks: { checks: Array<{ ok: boolean; text: string }> } | null } | null;
  lastGreen: { stamp: string; id: string; commit: string | null; at: string } | null;
  milestone: { key: string; title: string; done: number; total: number; formula: string; status_note: string | null } | null;
  milestones: Array<{ key: string; kind: string; title: string; done: number; total: number; cdOpen: number; formula: string; status_note: string | null; limitation: string }>;
  sources: Array<{ id: string; label: string; state: string; lastSuccessAt: string | null; detail: string | null; lastError: string | null }>;
  tree: { branch: string | null; oid: string | null; count: number; at: string } | null;
  drives: Array<{ drive: string; mounted: boolean; freeGb: number | null; belowStopLine: boolean | null }>;
}

// A Positivus-style landing page made only of Mission Control data: hero (verdict + real captures in the
// Lumina slider), source strip, attention "service" cards, next-step CTA, dark "active now" band, numbered
// milestone accordion, agent cards, and a dark carousel of what changed since the last visit.

const KIND_ART: Record<string, typeof Bug> = { crash: Bug, decision: Gavel, tree: GitBranch, lock: Lock, disk: HardDrive, nightly: Zap, evidence: ImageOff, source: Plug };
const VARIANTS = ['grey', 'lime', 'dark'] as const;
const CARDS_SHOWN = 6;

function SectionHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-sechead">
      <h2><span className="mc-hl">{title}</span></h2>
      {children && <p>{children}</p>}
    </div>
  );
}

export default function OverviewView() {
  const { data, error, loading, reload } = useApi<Overview>('/api/overview', { refreshOn: ['event', 'lock', 'app', 'decision', 'source', 'git'], debounceMs: 2500, intervalMs: 60_000 });
  const [showAll, setShowAll] = useState(false);
  if (error) return <ErrorState error={error} retry={reload} />;
  if (loading || !data) return <div className="space-y-10"><Skeleton lines={3} className="max-w-xl" /><Skeleton lines={10} /></div>;
  const d = data;
  const n = d.nightly;
  const total = n ? (n.passed ?? 0) + (n.failed ?? 0) : 0;
  const red = n?.verdict === 'RED';
  const word = !n ? 'not reported' : n.verdict === 'GREEN' ? 'green' : red ? 'red' : 'unknown';
  const newCount = d.sinceCounts.reduce((a, c) => a + c.n, 0);
  const cards = d.attention.slice(0, CARDS_SHOWN);
  const rest = d.attention.slice(CARDS_SHOWN);
  const [lead, ...more] = d.next.steps;

  return (
    <div className="px">
      {/* ------------------------------------------------ the board: machine, lanes, gates, what is waiting, the feed */}
      <HomeBoard overview={{ milestones: d.milestones, nightly: d.nightly ? { passed: d.nightly.passed, failed: d.nightly.failed } : null }} />

      <div className="px-verdict">
        <p>Last night&rsquo;s build is <b style={{ color: red ? 'var(--color-err, #b91c1c)' : n?.verdict === 'GREEN' ? 'var(--color-ok, #15803d)' : undefined }}>{word}</b>{n ? <> &mdash; {n.passed ?? 0} of {total} checks on nightly <b>{n.stamp}</b>, <Time iso={n.occurred_at} rel />, tree at <a href={`#/git?commit=${n.commit_ref}`} className="mono">{short(n.commit_ref)}</a>.</> : <>. No nightly RESULTS.md is indexed yet.</>} <Time iso={d.since} rel /> since your last visit &middot; {fmtNum(newCount)} new records. <button type="button" className="underline" onClick={() => navigate('#/assistant?brief=1')}>Brief me</button> &middot; <button type="button" className="underline" onClick={() => window.open('#/report', '_blank', 'noopener')}>Morning report</button></p>
      </div>

      {/* the nightly checks read below the stage, where they have room to wrap */}
      {n?.checks?.checks.length ? (
        <ul className="px-checks px-checks-under" aria-label="Nightly checks">
          {n.checks.checks.slice(0, 6).map((c, i) => <li key={i} className={c.ok ? 'ok' : 'bad'} title={c.text}><span aria-label={c.ok ? 'pass' : 'fail'}>{c.ok ? '✓' : '✕'}</span>{c.text.split('|')[0].trim()}</li>)}
          {n.checks.checks.length > 6 && <li className="more"><a href={`#/verification?nightly=${encodeURIComponent(n.id)}`}>+{n.checks.checks.length - 6} more</a></li>}
        </ul>
      ) : null}

      {/* ------------------------------------------------ source strip */}
      <section className="px-logos" aria-label="Data sources">
        {d.sources.map((s) => (
          <a key={s.id} href="#/settings?tab=sources" className={cx('px-logo', s.state !== 'connected' && 'is-off')} title={s.lastError ?? s.detail ?? ''}>
            <span className="px-logo-name">{s.label}</span>
            <span className="px-logo-state">{s.state === 'connected' ? (s.lastSuccessAt ? relTime(s.lastSuccessAt) : 'connected') : s.state.replace('_', ' ')}</span>
          </a>
        ))}
      </section>

      {/* ------------------------------------------------ attention */}
      <section className="px-sec" id="attention">
        <SectionHead title="Attention">{d.attention.length ? `${d.attention.length} things are waiting on you. Each card opens its evidence.` : 'Nothing is waiting on you: no open decisions, a clean tree, no stale locks.'}</SectionHead>
        <div className="px-services">
          {cards.map((a, i) => {
            const v = VARIANTS[i % 3];
            const Art = KIND_ART[a.kind] ?? Zap;
            return (
              <a key={i} href={a.link} className={cx('px-service', `v-${v}`)}>
                <div className="px-service-body">
                  <span className="px-service-kind">{a.kind}</span>
                  <h3 className="px-service-title">{a.title}</h3>
                  <p className="px-service-detail">{a.detail}</p>
                  <span className="px-service-foot"><ArrowDisc tone={v === 'dark' ? 'light' : 'ink'} /><span>Open evidence</span></span>
                </div>
                <span className="px-service-art" aria-hidden><Art strokeWidth={1.3} /></span>
              </a>
            );
          })}
        </div>
        {rest.length > 0 && (
          <div className="mt-8">
            <Button variant="secondary" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>{showAll ? 'Show fewer' : `Show all ${d.attention.length}`}</Button>
            <AnimatePresence initial={false}>
              {showAll && (
                <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 160, damping: 24 }} className="px-list">
                  {rest.map((a, i) => <li key={i}><a href={a.link}><span className="mc-tag bg-surface-2 text-fg">{a.kind}</span><span className="truncate">{a.title}</span><span className="px-list-basis">{a.basis}</span></a></li>)}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>
        )}
      </section>

      {/* ------------------------------------------------ next step CTA */}
      <section className="px-cta">
        <div className="px-cta-copy">
          <h2 className="px-h3">{lead ? lead.title : 'No unblocked step right now'}</h2>
          <p>{lead?.next ?? (lead ? lead.reason : 'Every unticked BACKLOG item is blocked or waiting on a [DIRECTOR] decision.')}</p>
          {lead && <div className="flex flex-wrap items-center gap-3 mt-6"><Button variant="primary" onClick={() => navigate(`#/board?item=${encodeURIComponent(lead.key)}`)}>Open on the board</Button><span className="text-[13px] text-muted">{lead.section} · BACKLOG.md:{lead.line}</span></div>}
          {more.length > 0 && <ul className="px-cta-more">{more.map((s) => <li key={s.key}><a href={`#/board?item=${encodeURIComponent(s.key)}`}><span className="mc-tag bg-bg text-fg">{s.section}</span>{s.title}</a></li>)}</ul>}
        </div>
        {d.milestone && (
          <a href="#/roadmap" className="px-cta-art" aria-label={`${d.milestone.key}: ${d.milestone.done} of ${d.milestone.total}`}>
            <span className="px-star" aria-hidden />
            <span className="px-cta-key">{d.milestone.key}</span>
            <span className="px-cta-frac tnum">{d.milestone.done}/{d.milestone.total}</span>
          </a>
        )}
      </section>

      {/* ------------------------------------------------ active now (dark band) */}
      <section className="px-sec">
        <SectionHead title="Active now">The app, the agents, the locks and the tree, as the machine sees them this minute.</SectionHead>
        <div className="px-cases">
          <div>
            <p><b>{d.active.app.label}</b> {d.active.app.configured ? (d.active.app.running ? <>running (pid {d.active.app.pids.join(', ')}).</> : <>not running.</>) : <>is not watched: name its processes in Tools/otto_profile.json.</>}{d.active.app.building > 0 ? ` ${d.active.app.building} build process${d.active.app.building === 1 ? '' : 'es'} active.` : ''}</p>
            <a href="#/verification">Verification <ArrowDisc tone="lime" className="px-case-disc" /></a>
          </div>
          <div>
            <p><b>{d.active.sessions.length} agent{d.active.sessions.length === 1 ? '' : 's'}</b> running{d.active.sessions.length ? `, the latest wrote ${d.active.sessions[0]?.lastWrite ? relTime(d.active.sessions[0].lastWrite) : 'nothing yet'}` : ''}.</p>
            <a href="#/agents">The orrery <ArrowDisc tone="lime" className="px-case-disc" /></a>
          </div>
          <div>
            <p><b>{d.active.locks.length} lock{d.active.locks.length === 1 ? '' : 's'}</b> held{d.active.locks.some((l) => l.stale) ? `, ${d.active.locks.filter((l) => l.stale).length} stale` : ''}.{d.active.claimsNotOnBacklog.length > 0 && ` ${d.active.claimsNotOnBacklog.length} not matched to a BACKLOG item.`}</p>
            <a href="#/agents">Locks & lanes <ArrowDisc tone="lime" className="px-case-disc" /></a>
          </div>
          <div>
            <p><b>{d.tree?.branch ?? 'git'}</b> {d.tree ? <>at {short(d.tree.oid)}, {d.tree.count ? `${d.tree.count} uncommitted` : 'clean'}.</> : 'not read yet.'} {d.drives.map((x) => `${x.drive} ${x.mounted ? `${fmtNum(x.freeGb)} GB free${x.belowStopLine ? ' (below stop line)' : ''}` : 'unmounted'}`).join(' · ')}</p>
            <a href="#/git">Git & changes <ArrowDisc tone="lime" className="px-case-disc" /></a>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ milestones accordion */}
      {d.milestones.length > 0 && <Milestones items={d.milestones} current={d.milestone?.key ?? null} />}

      {/* ------------------------------------------------ agents */}
      <section className="px-sec">
        <SectionHead title="Agents">Claude Code sessions running on this machine right now. Each card opens its timeline.</SectionHead>
        {d.active.sessions.length === 0 ? <p className="text-muted">No Claude Code process is running.</p> : (
          <div className="px-team">
            {d.active.sessions.slice(0, 6).map((s) => (
              <a key={s.pid} href={`#/agents?session=${s.sessionId}`} className="px-member">
                <div className="px-member-top">
                  <span className="px-avatar" aria-hidden>{s.name.split('-').pop()?.slice(0, 2).toUpperCase()}</span>
                  <span className="min-w-0"><span className="block text-[18px] font-medium truncate">{s.name}</span><span className="block text-[13px] text-muted">pid {s.pid} · {s.entrypoint}</span></span>
                  <ArrowDisc className="ml-auto shrink-0" />
                </div>
                <p>{s.relevant ? 'Working on this project. ' : ''}Started <Time iso={s.startedAt} rel />; last wrote {s.lastWrite ? relTime(s.lastWrite) : 'nothing yet'}.</p>
              </a>
            ))}
          </div>
        )}
      </section>

      {/* ------------------------------------------------ since your last visit (dark carousel) */}
      <SinceCarousel events={d.highlights} />
    </div>
  );
}

function Milestones({ items, current }: { items: Overview['milestones']; current: string | null }) {
  const [open, setOpen] = useState(() => Math.max(0, items.findIndex((m) => m.key === current)));
  return (
    <section className="px-sec">
      <SectionHead title="Milestones">Straight from BACKLOG.md: ticked items over all items in each section.</SectionHead>
      <ol className="px-steps">
        {items.map((m, i) => {
          const isOpen = open === i;
          const pct = m.total ? Math.round((m.done / m.total) * 100) : 0;
          return (
            <li key={m.key} className={cx('px-step', isOpen && 'is-open')}>
              <button type="button" className="px-step-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? -1 : i)}>
                <span className="px-step-n tnum">{String(i + 1).padStart(2, '0')}</span>
                <span className="px-step-title">{m.key} · {m.title}</span>
                <span className="px-step-frac tnum">{m.done}/{m.total}</span>
                <span className="px-step-toggle" aria-hidden>{isOpen ? <Minus className="size-6" /> : <Plus className="size-6" />}</span>
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 170, damping: 24 }} className="overflow-hidden">
                    <div className="px-step-body">
                      <div className="px-meter" role="meter" aria-label={`${m.key} progress`} aria-valuemin={0} aria-valuemax={m.total} aria-valuenow={m.done}><span style={{ width: `${pct}%` }} /></div>
                      <p>{m.formula}{m.status_note ? ` — ${m.status_note}` : ''}{m.cdOpen ? ` · ${m.cdOpen} open [DIRECTOR] decision${m.cdOpen === 1 ? '' : 's'}` : ''}</p>
                      <p className="text-[13px]">{m.limitation}</p>
                      <a className="mc-link" href="#/roadmap">Open the roadmap</a>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function SinceCarousel({ events }: { events: ApiEvent[] }) {
  const [i, setI] = useState(0);
  if (!events.length) {
    return (
      <section className="px-sec">
        <SectionHead title="Since you left">Commits, ticks, nightlies, decisions, crashes and memory — the highlights, not the log lines.</SectionHead>
        <div className="px-testi px-testi-empty">
          <p className="px-bubble-title">Quiet since your last visit. Nothing new worth a highlight has landed; routine events are in Live Activity.</p>
          <Button variant="subtle" onClick={() => navigate('#/activity')}>Open Live Activity</Button>
        </div>
      </section>
    );
  }
  const count = events.length;
  const go = (k: number) => setI(((k % count) + count) % count);
  return (
    <section className="px-sec">
      <SectionHead title="Since you left">Commits, ticks, nightlies, decisions, crashes and memory — the highlights, not the log lines.</SectionHead>
      <div className="px-testi" onKeyDown={(e) => { if (e.key === 'ArrowRight') go(i + 1); if (e.key === 'ArrowLeft') go(i - 1); }}>
        <div className="px-testi-viewport">
          <motion.ul className="px-testi-track" animate={{ x: `calc(50% - ${i} * var(--testi-w) - ${i} * var(--testi-gap) - var(--testi-w) / 2)` }} transition={{ type: 'spring', stiffness: 120, damping: 20 }}>
            {events.map((e, k) => (
              <li key={e.id} className={cx('px-quote', k === i && 'is-on')} aria-hidden={k !== i}>
                <button type="button" className="px-bubble" onClick={() => setParam('event', e.id)} tabIndex={k === i ? 0 : -1}>
                  <span className="px-bubble-title">{e.title}</span>
                  {e.summary && <span className="px-bubble-sum">{e.summary}</span>}
                </button>
                <div className="px-quote-who"><span className="text-lime">{e.actor ?? e.source}</span><span>{e.type} · <Time iso={e.occurredAt} rel /></span></div>
              </li>
            ))}
          </motion.ul>
        </div>
        <div className="px-testi-nav">
          <button type="button" aria-label="Previous highlight" onClick={() => go(i - 1)}><ChevronLeft className="size-6" /></button>
          <div className="px-dots" role="tablist" aria-label="Highlights">
            {events.slice(0, 12).map((e, k) => <button key={e.id} type="button" role="tab" aria-selected={k === i} aria-label={`Highlight ${k + 1}`} className={cx('px-dot', k === i && 'is-on')} onClick={() => go(k)} />)}
          </div>
          <button type="button" aria-label="Next highlight" onClick={() => go(i + 1)}><ChevronRight className="size-6" /></button>
        </div>
      </div>
    </section>
  );
}
