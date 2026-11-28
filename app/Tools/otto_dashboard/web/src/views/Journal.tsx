import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Download, History, PenLine, Printer, CalendarDays, Waypoints, Milestone, Pencil, Trash2, RotateCcw, Bot, User, Cpu } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useRoute, setParam } from '../lib/hooks';
import { Badge, Button, EmptyState, ErrorState, Field, Modal, PageHeader, Panel, Segmented, Skeleton, Time, inputCls, textareaCls, cx, useToast } from '../components/ui';
import { EventLine, type ApiEvent } from '../components/events';
import { fmtDate, localDay, timezone } from '../lib/format';

interface Entry { id: string; kind: string; title: string; body: string; author: string; author_kind: string; created_at: string; updated_at: string; occurred_at: string; workstream: string | null; tags: string[]; refs: Array<{ kind: string; id: string }>; rev: number }
interface Daily { date: string; tz: string; author: string; commits: ApiEvent[]; ticks: ApiEvent[]; nightlies: ApiEvent[]; harness: ApiEvent[]; setbacks: ApiEvent[]; memory: ApiEvent[]; decisionsAnswered: ApiEvent[]; sessions: Array<{ id: string; title: string | null; started_at: string; last_at: string; tool_calls: number; tool_errors: number; last_text: string | null }>; journal: Entry[]; counts: Array<{ source_id: string; n: number }>; gaps: string[] }

export default function Journal() {
  const route = useRoute();
  const tab = (route.params.get('tab') as 'entries' | 'daily' | 'workstreams' | 'weekly') ?? 'entries';
  return (
    <div>
      <PageHeader title="Journal" subtitle="The permanent record. Your entries are first-class; computed summaries are labelled and never overwrite what you wrote. Every edit keeps a revision."
        actions={<>
          <Segmented label="Journal section" value={tab} onChange={(v) => setParam('tab', v)} options={[{ value: 'entries', label: 'Entries' }, { value: 'daily', label: 'Daily' }, { value: 'workstreams', label: 'Where we left off' }, { value: 'weekly', label: 'Weekly & eras' }]} />
          <Button size="sm" variant="ghost" icon={<Download className="size-3.5" />} onClick={() => window.open('/api/journal/export?format=md', '_blank')}>Markdown</Button>
          <Button size="sm" variant="ghost" icon={<Download className="size-3.5" />} onClick={() => window.open('/api/journal/export?format=json', '_blank')}>JSON</Button>
          <Button size="sm" variant="ghost" icon={<Printer className="size-3.5" />} onClick={() => window.open('#/report', '_blank', 'noopener')}>Morning report</Button>
        </>} />
      {tab === 'entries' && <Entries focus={route.params.get('id')} />}
      {tab === 'daily' && <DailyView date={route.params.get('date')} />}
      {tab === 'workstreams' && <Workstreams />}
      {tab === 'weekly' && <Weekly />}
    </div>
  );
}

const authorIcon = (k: string) => k === 'human' ? <User className="size-3" /> : k === 'ai' ? <Bot className="size-3" /> : <Cpu className="size-3" />;
const authorLabel = (k: string) => k === 'human' ? 'written by you' : k === 'ai' ? 'AI-written' : 'computed';

function Entries({ focus }: { focus: string | null }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const url = `/api/journal?${new URLSearchParams({ ...(q ? { q } : {}), ...(kind ? { kind } : {}) })}`;
  const { data, error, loading, reload } = useApi<{ entries: Entry[] }>(url, { refreshOn: ['journal'] });
  const [editing, setEditing] = useState<Entry | null>(null);
  const [revs, setRevs] = useState<Entry | null>(null);
  const byDay = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of data?.entries ?? []) { const d = localDay(e.occurred_at); m.set(d, [...(m.get(d) ?? []), e]); }
    return [...m.entries()];
  }, [data]);
  useEffect(() => { if (focus) document.getElementById(`j-${focus}`)?.scrollIntoView({ block: 'center' }); }, [focus, data]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search the journal" className={cx(inputCls, 'max-w-sm')} placeholder="Search the journal…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Kind" className={cx(inputCls, 'max-w-[180px]')} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All kinds</option>{['progress', 'idea', 'decision', 'blocker', 'question', 'playtest', 'reference', 'intention', 'lesson', 'setback', 'summary', 'chapter', 'note'].map((k) => <option key={k}>{k}</option>)}
        </select>
        <span className="text-[12px] text-subtle self-center">Press <kbd className="mono">Ctrl J</kbd> anywhere to capture.</span>
      </div>
      {error && <ErrorState error={error} retry={reload} />}
      {loading ? <Skeleton lines={8} /> : !byDay.length ? (
        <Panel><EmptyState icon={<BookOpen className="size-6" />} title={q ? 'No entries match' : 'The journal is empty'} detail="Capture progress, ideas, decisions with rationale, blockers, playtest notes and next-session intentions. Decision answers are added automatically." /></Panel>
      ) : byDay.map(([day, entries]) => (
        <section key={day} aria-label={fmtDate(entries[0].occurred_at)}>
          <h2 className="text-[12px] font-semibold text-subtle mb-2 flex items-center gap-2"><CalendarDays className="size-3.5" aria-hidden />{fmtDate(entries[0].occurred_at)}<a className="text-accent underline font-normal" href={`#/journal?tab=daily&date=${day}`}>day summary</a></h2>
          <div className="space-y-2">
            {entries.map((e) => (
              <article key={e.id} id={`j-${e.id}`} className={cx('panel p-4', focus === e.id && 'ring-2 ring-accent')}>
                <div className="flex flex-wrap items-center gap-1.5 mb-1">
                  <Badge tone={e.kind === 'blocker' ? 'warn' : e.kind === 'decision' ? 'amber' : e.kind === 'reference' ? 'magenta' : 'accent'}>{e.kind}</Badge>
                  <Badge tone={e.author_kind === 'human' ? 'ok' : 'notice'} icon={authorIcon(e.author_kind)}>{authorLabel(e.author_kind)}</Badge>
                  {e.workstream && <Badge>{e.workstream}</Badge>}
                  {e.tags.map((t) => <Badge key={t} tone={t.startsWith('REFERENCE') ? 'magenta' : 'neutral'}>#{t}</Badge>)}
                  <span className="ml-auto flex items-center gap-1 text-[11.5px] text-subtle"><Time iso={e.occurred_at} />{e.rev > 1 && <> · rev {e.rev}</>}</span>
                </div>
                <h3 className="text-[14px] font-semibold">{e.title}</h3>
                {e.body && <div className="text-[13px] text-muted whitespace-pre-wrap mt-1">{e.body}</div>}
                {e.refs.length > 0 && <div className="flex flex-wrap gap-1.5 mt-2">{e.refs.map((r, i) => <a key={i} href={r.kind === 'build' || r.kind === 'commit' ? `#/git?commit=${r.id}` : `#/search?q=${encodeURIComponent(r.id)}`} className="text-[11.5px] mono text-accent underline">{r.kind}:{r.id.slice(0, 24)}</a>)}</div>}
                <div className="flex gap-1 mt-2 -ml-2">
                  <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(e)}>Edit</Button>
                  <Button size="sm" variant="ghost" icon={<History className="size-3.5" />} onClick={() => setRevs(e)}>Revisions</Button>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
      <EditEntry entry={editing} onClose={() => setEditing(null)} onSaved={reload} />
      <Revisions entry={revs} onClose={() => setRevs(null)} onRestored={reload} />
    </div>
  );
}

function EditEntry({ entry, onClose, onSaved }: { entry: Entry | null; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [reason, setReason] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const toast = useToast();
  useEffect(() => { if (entry) { setTitle(entry.title); setBody(entry.body); setReason(''); setConfirmDelete(false); } }, [entry]);
  const save = async () => { await api.put(`/api/journal/${entry!.id}`, { title, body, reason: reason || undefined }); toast({ tone: 'ok', text: 'Saved as a new revision' }); onSaved(); onClose(); };
  const del = async () => { await api.del(`/api/journal/${entry!.id}?confirm=yes`); toast({ tone: 'ok', text: 'Hidden. Restorable from its revisions.' }); onSaved(); onClose(); };
  return (
    <Modal open={!!entry} onOpenChange={(v) => !v && onClose()} title="Edit journal entry" description="The previous text is kept as a revision."
      footer={<>
        {confirmDelete ? <Button variant="danger" icon={<Trash2 className="size-3.5" />} onClick={del} className="mr-auto">Confirm hide</Button> : <Button variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirmDelete(true)} className="mr-auto">Hide entry…</Button>}
        <Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabledReason={!title.trim() ? 'title required' : null}>Save revision</Button>
      </>}>
      <div className="space-y-3">
        <Field label="Title">{(id) => <input id={id} className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <Field label="Details">{(id) => <textarea id={id} className={textareaCls} rows={8} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        <Field label="Reason for the edit (optional)">{(id) => <input id={id} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

function Revisions({ entry, onClose, onRestored }: { entry: Entry | null; onClose: () => void; onRestored: () => void }) {
  const { data } = useApi<{ revisions: Array<{ rev: number; at: string; title: string; body: string; author: string; author_kind: string; reason: string | null }> }>(entry ? `/api/journal/${entry.id}/revisions` : null);
  return (
    <Modal open={!!entry} onOpenChange={(v) => !v && onClose()} title={`Revisions: ${entry?.title ?? ''}`} wide>
      <ol className="space-y-3">
        {data?.revisions.map((r) => (
          <li key={r.rev} className="rounded-lg border hairline p-3">
            <div className="flex items-center gap-2 text-[12px] text-subtle mb-1"><Badge>rev {r.rev}</Badge><Time iso={r.at} /><span>{r.author} ({r.author_kind})</span><span>· {r.reason}</span>
              {entry && r.rev !== entry.rev && <Button size="sm" variant="ghost" className="ml-auto" icon={<RotateCcw className="size-3.5" />} onClick={async () => { await api.post(`/api/journal/${entry.id}/restore`, { rev: r.rev }); onRestored(); onClose(); }}>Restore</Button>}
            </div>
            <div className="text-[13px] font-medium">{r.title}</div>
            <div className="text-[12.5px] text-muted whitespace-pre-wrap">{r.body}</div>
          </li>
        ))}
      </ol>
    </Modal>
  );
}

function DailyView({ date }: { date: string | null }) {
  const today = localDay(new Date().toISOString());
  const d = date ?? today;
  const { data, error, loading } = useApi<Daily>(`/api/journal/daily?date=${d}`, { refreshOn: ['journal', 'git'] });
  const shift = (n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); setParam('date', x.toISOString().slice(0, 10)); };
  const Section = ({ title, items, empty }: { title: string; items: ApiEvent[]; empty: string }) => (
    <Panel title={`${title} (${items.length})`} bodyClass="p-0">{items.length ? <div className="divide-y divide-[var(--border)]">{items.map((e) => <EventLine key={e.id} ev={e} compact onOpen={(id) => setParam('event', id)} />)}</div> : <div className="px-4 py-3 text-[12.5px] text-subtle">{empty}</div>}</Panel>
  );
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={() => shift(-1)} aria-label="Previous day">←</Button>
        <input type="date" aria-label="Day" className={cx(inputCls, 'w-44')} value={d} max={today} onChange={(e) => setParam('date', e.target.value)} />
        <Button size="sm" onClick={() => shift(1)} disabledReason={d >= today ? 'that is today' : null} aria-label="Next day">→</Button>
        <span className="text-[12px] text-subtle">{timezone()} · {data?.author}</span>
      </div>
      {error && <ErrorState error={error} />}
      {loading || !data ? <Skeleton lines={10} /> : (
        <>
          {data.gaps.length > 0 && <div role="note" className="border-l-2 border-warn bg-warn-soft px-3 py-2 text-[12.5px] text-warn">Coverage gaps: {data.gaps.join(' · ')}</div>}
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Done — backlog ticks" items={data.ticks} empty="No BACKLOG items ticked this day." />
            <Section title="Commits" items={data.commits} empty="No commits." />
            <Section title="Verification" items={[...data.nightlies, ...data.harness]} empty="No nightly or harness runs." />
            <Section title="Setbacks" items={data.setbacks} empty="No failures, crashes or refused builds recorded." />
            <Section title="What OTTO learned" items={data.memory} empty="No memory changes." />
            <Section title="Decisions answered" items={data.decisionsAnswered} empty="None." />
          </div>
          <Panel title={`Agent sessions (${data.sessions.length})`}>
            {data.sessions.length ? <ul className="space-y-2">{data.sessions.map((s) => <li key={s.id} className="text-[13px]"><a className="text-accent underline" href={`#/agents?session=${s.id}`}>{s.title ?? s.id}</a> <span className="text-subtle">· <Time iso={s.started_at} /> → <Time iso={s.last_at} /> · {s.tool_calls} tool calls, {s.tool_errors} errors</span>{s.last_text && <div className="text-[12px] text-muted line-clamp-2">Last message: {s.last_text}</div>}</li>)}</ul> : <div className="text-[12.5px] text-subtle">No relevant sessions this day.</div>}
          </Panel>
          <Panel title={`Your entries (${data.journal.length})`}>{data.journal.length ? data.journal.map((j) => <div key={j.id} className="py-1 text-[13px]"><Badge className="mr-2">{j.kind}</Badge>{j.title}</div>) : <div className="text-[12.5px] text-subtle">No journal entries. <a className="text-accent underline" href="#/journal">Capture one</a>.</div>}</Panel>
        </>
      )}
    </div>
  );
}

function Workstreams() {
  const { data, error, loading } = useApi<{ workstreams: Array<{ workstream: string; events: number; lastActivity: string; lastEvents: ApiEvent[]; intention: { title: string; body: string; occurred_at: string } | null; openItems: Array<{ key: string; title: string; next: string | null }>; held: Array<{ path: string | null; holder: string | null; ageMin: number | null }>; leftOff: string | null; resume: string[] }>; handoffs: ApiEvent[] }>('/api/journal/workstreams', { refreshOn: ['journal', 'lock'] });
  if (error) return <ErrorState error={error} />;
  if (loading || !data) return <Skeleton lines={8} />;
  return (
    <div className="space-y-4">
      {data.handoffs.length > 0 && <Panel title="Latest handoff prompts (Z:)" bodyClass="p-0"><div className="divide-y divide-[var(--border)]">{data.handoffs.map((e) => <EventLine key={e.id} ev={e} compact onOpen={(id) => setParam('event', id)} />)}</div></Panel>}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.workstreams.map((w) => (
          <Panel key={w.workstream} title={<span className="flex items-center gap-1.5"><Waypoints className="size-3.5" aria-hidden />{w.workstream}</span>} actions={<span className="text-[11.5px] text-subtle">last <Time iso={w.lastActivity} rel /></span>}>
            <div className="space-y-2 text-[13px]">
              <div><span className="text-subtle">Where we left off: </span>{w.leftOff ?? 'unknown'}</div>
              <div><span className="text-subtle">How to resume:</span>{w.resume.length ? <ul className="list-disc pl-5 text-muted">{w.resume.map((r, i) => <li key={i}>{r}</li>)}</ul> : <span className="text-muted"> no intention or BACKLOG "Next" line recorded — capture a Next-session entry.</span>}</div>
              {w.openItems.length > 0 && <div className="flex flex-wrap gap-1.5">{w.openItems.map((i) => <a key={i.key} href={`#/board?item=${encodeURIComponent(i.key)}`}><Badge tone="accent">{i.title.slice(0, 50)}</Badge></a>)}</div>}
            </div>
          </Panel>
        ))}
      </div>
    </div>
  );
}

function Weekly() {
  const weekly = useApi<{ weeks: Array<{ week: string; counts: Record<string, number> }> }>('/api/journal/weekly');
  const eras = useApi<{ manual: Entry[]; computed: Array<{ section: string; first: string; last: string; n: number; basis: string }>; firstCommit: { t: string; subject: string } | null }>('/api/journal/eras');
  const LABEL: Record<string, string> = { 'git.commit': 'commits', 'backlog.ticked': 'ticks', 'nightly.green': 'green nightlies', 'nightly.red': 'red nightlies', 'decision.answered': 'decisions', 'memory.changed': 'memory', journal: 'journal', 'harness.soak': 'soaks', 'harness.verify': 'verifications' };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Weekly digest" subtitle="Counts per week (Monday start, your timezone)">
        {weekly.loading ? <Skeleton /> : <ul className="space-y-2">{weekly.data?.weeks.map((w) => <li key={w.week} className="text-[13px]"><div className="font-medium">Week of {fmtDate(`${w.week}T12:00:00Z`)}</div><div className="flex flex-wrap gap-1.5 mt-1">{Object.entries(w.counts).map(([k, n]) => <Badge key={k} tone={k === 'nightly.red' ? 'err' : 'neutral'}>{n} {LABEL[k] ?? k}</Badge>)}</div></li>)}</ul>}
      </Panel>
      <Panel title={<span className="flex items-center gap-1.5"><Milestone className="size-3.5" aria-hidden />Chapters & milestone eras</span>} subtitle="Computed from committed BACKLOG.md history; add your own chapters as journal entries of kind 'chapter'">
        {eras.loading ? <Skeleton /> : (
          <ol className="relative border-l border-line ml-2 space-y-3">
            {eras.data?.firstCommit && <li className="ml-4"><span className="absolute -left-1.5 size-3 rounded-full bg-accent" aria-hidden /><div className="text-[13px] font-medium">Git history begins</div><div className="text-[12px] text-muted"><Time iso={eras.data.firstCommit.t} /> — {eras.data.firstCommit.subject}</div></li>}
            {eras.data?.computed.map((c) => <li key={c.section} className="ml-4"><span className="absolute -left-1.5 size-3 rounded-full bg-surface-3 border border-line-strong" aria-hidden /><div className="text-[13px] font-medium">{c.section}: {c.n} tick(s)</div><div className="text-[12px] text-muted"><Time iso={c.first} /> → <Time iso={c.last} /></div><div className="text-[11px] text-subtle">{c.basis}</div></li>)}
            {eras.data?.manual.map((m) => <li key={m.id} className="ml-4"><span className="absolute -left-1.5 size-3 rounded-full bg-amber" aria-hidden /><div className="text-[13px] font-medium">{m.title}</div><div className="text-[12px] text-muted"><Time iso={m.occurred_at} /> · your chapter</div></li>)}
          </ol>
        )}
      </Panel>
    </div>
  );
}

export { PenLine };
