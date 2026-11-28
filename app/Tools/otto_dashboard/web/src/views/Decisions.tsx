import { useMemo, useState } from 'react';
import { Gavel, CheckCircle2, FileOutput, ShieldAlert, History, PenLine } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useRoute } from '../lib/hooks';
import { Badge, Button, EmptyState, ErrorState, PageHeader, Panel, Segmented, Skeleton, Time, textareaCls, inputCls, cx, useToast, Field } from '../components/ui';
import { ActionDialog, type ActionRequest } from '../components/actions';

interface Decision {
  id: string; origin: 'backlog_cd' | 'nightly_report' | 'manual'; question: string; recommendation: string | null; options: string[]; tags: string[]; context: string | null; status: string;
  raisedAt: string | null; ref: { file?: string; line?: number; stamp?: string; number?: number; item?: string } | null; answers: Array<{ id: number; at: string; answer: string; rationale: string | null; exported_commit: string | null }>; waiting: boolean; latestReport: boolean;
}

export default function Decisions() {
  const route = useRoute();
  const { data, error, loading, reload } = useApi<{ decisions: Decision[]; tagNote: string }>('/api/decisions', { refreshOn: ['decision'] });
  const [tab, setTab] = useState<'waiting' | 'answered' | 'all'>('waiting');
  const [action, setAction] = useState<ActionRequest | null>(null);
  const [newQ, setNewQ] = useState('');
  const focus = route.params.get('id');
  const list = useMemo(() => (data?.decisions ?? []).filter((d) => tab === 'all' ? true : tab === 'waiting' ? d.waiting : d.answers.length > 0), [data, tab]);
  const unexported = (data?.decisions ?? []).filter((d) => d.answers.some((a) => !a.exported_commit));
  if (error) return <ErrorState error={error} retry={reload} />;
  return (
    <div>
      <PageHeader title="Decisions" subtitle="Every open [DIRECTOR] item in BACKLOG.md and every numbered decision from the latest morning report. Answering records it here immediately; writing it into the project is a separate, gated action."
        actions={<>
          <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'waiting', label: `Waiting (${data?.decisions.filter((d) => d.waiting).length ?? 0})` }, { value: 'answered', label: 'Answered' }, { value: 'all', label: 'All' }]} />
          <Button size="sm" icon={<FileOutput className="size-3.5" />} disabledReason={unexported.length ? null : 'no answers waiting to be exported'} onClick={() => setAction({ kind: 'decisions.export', params: { decisionIds: unexported.map((d) => d.id) } })}>Export {unexported.length || ''} to project…</Button>
        </>} />
      {loading ? <Skeleton lines={8} /> : list.length === 0 ? (
        <Panel><EmptyState icon={<CheckCircle2 className="size-6 text-ok" />} title={tab === 'waiting' ? 'Nothing is waiting on you' : 'No decisions here'} detail="Open [DIRECTOR] items appear when BACKLOG.md marks them; numbered decisions appear when a nightly REPORT.md lists them." /></Panel>
      ) : (
        <div className="space-y-3">{list.map((d) => <DecisionCard key={d.id} d={d} focused={focus === d.id} onChanged={reload} onWriteBack={setAction} />)}</div>
      )}
      <Panel title="Raise a decision yourself" className="mt-6">
        <div className="flex gap-2">
          <input aria-label="New decision question" className={inputCls} value={newQ} onChange={(e) => setNewQ(e.target.value)} placeholder="e.g. Should the district map ship with fast travel from day one?" />
          <Button variant="secondary" disabledReason={newQ.trim().length < 3 ? 'write the question' : null} onClick={async () => { await api.post('/api/decisions', { question: newQ.trim() }); setNewQ(''); reload(); }}>Add</Button>
        </div>
        <p className="text-[11.5px] text-subtle mt-2">{data?.tagNote}</p>
      </Panel>
      <ActionDialog request={action} onClose={() => setAction(null)} onDone={() => reload()} />
    </div>
  );
}

function DecisionCard({ d, focused, onChanged, onWriteBack }: { d: Decision; focused: boolean; onChanged: () => void; onWriteBack: (a: ActionRequest) => void }) {
  const [answer, setAnswer] = useState('');
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (a = answer) => {
    setBusy(true);
    try { await api.post(`/api/decisions/${encodeURIComponent(d.id)}/answer`, { answer: a, rationale: rationale || undefined }); toast({ tone: 'ok', text: 'Answer recorded in Mission Control (not yet written to the project)' }); setAnswer(''); setRationale(''); onChanged(); }
    catch (e) { toast({ tone: 'err', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const origin = d.origin === 'backlog_cd' ? `BACKLOG.md:${d.ref?.line}` : d.origin === 'nightly_report' ? `REPORT.md ${d.ref?.stamp} · #${d.ref?.number}` : 'raised in Mission Control';
  const last = d.answers[d.answers.length - 1];
  return (
    <article id={d.id} className={cx('panel p-4', d.waiting && d.origin === 'backlog_cd' && 'cd-glow', focused && 'ring-2 ring-accent')} aria-label={d.question}>
      <div className="flex flex-wrap items-center gap-1.5 mb-2">
        <Gavel className="size-4 text-amber" aria-hidden />
        <Badge tone={d.origin === 'backlog_cd' ? 'amber' : d.origin === 'nightly_report' ? 'notice' : 'accent'}>{d.origin === 'backlog_cd' ? '[DIRECTOR] item' : d.origin === 'nightly_report' ? `Decision ${d.ref?.number}` : 'manual'}</Badge>
        {d.waiting ? <Badge tone="warn">waiting on you</Badge> : d.answers.length ? <Badge tone="ok" icon={<CheckCircle2 className="size-3" />}>answered</Badge> : <Badge>{d.status.replace('_', ' ')}</Badge>}
        {d.tags.map((t) => <Badge key={t} tone="amber" icon={<ShieldAlert className="size-3" />} title="ASK FIRST category (INFERRED by keyword)">{t}</Badge>)}
        <span className="ml-auto text-[11.5px] text-subtle mono">{origin}</span>
      </div>
      <h3 className="text-[14.5px] font-semibold leading-snug">{d.question}</h3>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted mt-1">
        <span>Raised <Time iso={d.raisedAt} /></span>
        <span>Agent recommendation: {d.recommendation ? <span className="text-fg font-medium">{d.recommendation}</span> : <span className="text-subtle">none stated</span>}</span>
      </div>
      {d.context && <details className="mt-2"><summary className="text-[12.5px] text-muted cursor-pointer">Evidence text</summary><pre className="mt-1.5 whitespace-pre-wrap text-[12px] mono bg-bg-elev border hairline rounded-lg p-3 max-h-64 overflow-auto scroll-thin">{d.context}</pre></details>}
      {d.answers.length > 0 && (
        <div className="mt-3 border-l-2 border-line-strong pl-3 py-1 space-y-1">
          <div className="text-[12px] text-subtle flex items-center gap-1.5"><History className="size-3.5" aria-hidden />Your answer{d.answers.length > 1 ? `s (${d.answers.length})` : ''}</div>
          <div className="text-[13px]"><span className="font-medium">{last.answer}</span>{last.rationale && <span className="text-muted"> — {last.rationale}</span>}</div>
          <div className="text-[11.5px] text-subtle">recorded <Time iso={last.at} /> · {last.exported_commit ? <>exported in <a className="mono text-accent underline" href={`#/git?commit=${last.exported_commit}`}>{last.exported_commit.slice(0, 8)}</a></> : 'app-only (not yet written to the project)'}</div>
        </div>
      )}
      {(d.waiting || d.origin === 'manual') && (
        <div className="mt-3 space-y-2">
          {d.options.length > 0 && <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick answers">{d.options.map((o) => <Button key={o} size="sm" variant={o === d.recommendation ? 'subtle' : 'secondary'} onClick={() => setAnswer(o)}>{o}{o === d.recommendation ? ' (recommended)' : ''}</Button>)}</div>}
          <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto] items-end">
            <Field label="Answer">{(id) => <input id={id} className={inputCls} value={answer} onChange={(e) => setAnswer(e.target.value)} />}</Field>
            <Field label="Rationale (optional)">{(id) => <input id={id} className={inputCls} value={rationale} onChange={(e) => setRationale(e.target.value)} />}</Field>
            <Button variant="primary" icon={<PenLine className="size-3.5" />} loading={busy} disabledReason={!answer.trim() ? 'type or pick an answer' : null} onClick={() => save()}>Record answer</Button>
          </div>
        </div>
      )}
      {d.origin === 'backlog_cd' && d.answers.length > 0 && d.status === 'open' && (
        <div className="mt-3 flex items-center gap-2 text-[12.5px]">
          <span className="text-muted">BACKLOG.md still shows this [DIRECTOR] as open.</span>
          <Button size="sm" variant="subtle" onClick={() => onWriteBack({ kind: 'backlog.edit', params: { itemKey: d.ref?.item, edit: 'answer_cd', text: last.answer + (last.rationale ? ` — ${last.rationale}` : '') } })}>Write "[DIRECTOR] ANSWERED" into BACKLOG.md…</Button>
        </div>
      )}
    </article>
  );
}

export { textareaCls };
