import { useMemo, useState } from 'react';
import { ListChecks, CheckCircle2, CircleDot, Ban, Clock } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { Badge, EmptyState, ErrorState, PageHeader, Panel, Segmented, Skeleton, inputCls, cx } from '../components/ui';
import { MetricCard } from '../components/charts';

interface Item { id: string; section: string; text: string; status: 'verified' | 'implemented' | 'blocked' | 'deferred'; evidence: string; note?: string }
const TONE = { verified: 'ok', implemented: 'info', blocked: 'err', deferred: 'neutral' } as const;
const ICON = { verified: <CheckCircle2 className="size-3" />, implemented: <CircleDot className="size-3" />, blocked: <Ban className="size-3" />, deferred: <Clock className="size-3" /> };

export default function Requirements() {
  const { data, error, loading } = useApi<{ updated: string; legend: Record<string, string>; items: Item[] }>('/api/requirements');
  const [status, setStatus] = useState<'all' | Item['status']>('all');
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of data?.items ?? []) { if (status !== 'all' && it.status !== status) continue; if (q && !`${it.text} ${it.evidence}`.toLowerCase().includes(q.toLowerCase())) continue; m.set(it.section, [...(m.get(it.section) ?? []), it]); }
    return [...m.entries()];
  }, [data, status, q]);
  if (error) return <ErrorState error={error} />;
  if (loading || !data) return <Skeleton lines={10} />;
  const count = (s: Item['status']) => data.items.filter((i) => i.status === s).length;
  return (
    <div className="space-y-4">
      <PageHeader title="Requirements" subtitle={<>The live checklist from docs/REQUIREMENTS.json (also in the repo as REQUIREMENTS.md). Updated {data.updated}. Nothing is marked verified without evidence.</>} />
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Verified" value={count('verified')} detail={data.legend.verified} meter={{ value: count('verified'), max: data.items.length }} icon={<CheckCircle2 className="size-3.5" />} />
        <MetricCard label="Implemented, not yet verified" value={count('implemented')} detail={data.legend.implemented} icon={<CircleDot className="size-3.5" />} />
        <MetricCard label="Blocked" value={count('blocked')} detail={data.legend.blocked} icon={<Ban className="size-3.5" />} />
        <MetricCard label="Deferred" value={count('deferred')} detail={data.legend.deferred} icon={<Clock className="size-3.5" />} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Segmented label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: `All ${data.items.length}` }, { value: 'verified', label: 'Verified' }, { value: 'implemented', label: 'Implemented' }, { value: 'blocked', label: 'Blocked' }, { value: 'deferred', label: 'Deferred' }]} />
        <input aria-label="Filter requirements" className={cx(inputCls, 'max-w-xs')} placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!groups.length ? <Panel><EmptyState icon={<ListChecks className="size-6" />} title="Nothing matches" /></Panel> : groups.map(([section, items]) => (
        <Panel key={section} title={section} bodyClass="p-0">
          <ul className="divide-y divide-[var(--border)]">{items.map((it) => (
            <li key={it.id} className="px-4 py-2.5 grid gap-1 md:grid-cols-[110px_1fr]">
              <div><Badge tone={TONE[it.status]} icon={ICON[it.status]}>{it.status}</Badge></div>
              <div className="min-w-0"><div className="text-[13px]">{it.text}</div><div className="text-[12px] text-muted mt-0.5">{it.evidence}</div>{it.note && <div className="text-[11.5px] text-subtle mt-0.5">{it.note}</div>}</div>
            </li>
          ))}</ul>
        </Panel>
      ))}
    </div>
  );
}
