import { Map as MapIcon, Ban, Gavel, Info } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { Badge, EmptyState, ErrorState, PageHeader, Panel, Skeleton } from '../components/ui';
import { ChartFrame, ProgressBars, StepLine, DataTable } from '../components/charts';

interface Roadmap {
  milestones: Array<{ key: string; kind: string; title: string; status_note: string | null; proof_line: string | null; total: number; done: number; cdOpen: number; pct: number | null; formula: string; limitation: string }>;
  series: Array<{ section: string; type: string; day: string; n: number }>;
  blockers: Array<{ key: string; section: string; title: string; why: string }>;
  order: string; formula: string; limitations: string[];
}

export default function Roadmap() {
  const { data, error, loading } = useApi<Roadmap>('/api/roadmap', { refreshOn: ['board'] });
  if (error) return <ErrorState error={error} />;
  if (loading || !data) return <Skeleton lines={12} />;
  const ms = data.milestones.filter((m) => m.kind === 'milestone');
  const bands = data.milestones.filter((m) => m.kind === 'band');
  const days = [...new Set(data.series.map((s) => s.day))].sort();
  const withTicks = [...new Set(data.series.filter((s) => s.type === 'backlog.ticked').map((s) => s.section))].filter(Boolean);
  const cumulative = (section: string) => {
    let c = 0;
    return days.map((d) => { c += data.series.filter((s) => s.section === section && s.day === d && s.type === 'backlog.ticked').reduce((a, s) => a + s.n, 0) - data.series.filter((s) => s.section === section && s.day === d && s.type === 'backlog.unticked').reduce((a, s) => a + s.n, 0); return { x: d.slice(5), y: c, label: `${d}: ${c} ticked` }; });
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Roadmap" subtitle={<>Game one, in build order: <span className="text-fg">{data.order}</span></>} />
      <div role="note" className="flex items-start gap-2 rounded-lg border hairline bg-surface-2 px-3 py-2 text-[12.5px] text-muted"><Info className="size-4 shrink-0 mt-0.5 text-info" aria-hidden /><div><span className="text-fg">{data.formula}</span> {data.limitations.join(' ')}</div></div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={<span className="flex items-center gap-1.5"><MapIcon className="size-3.5" aria-hidden />Milestones M1–M5</span>}>
          <ChartFrame title="Ticked items per milestone" table={<DataTable head={['Section', 'Ticked', 'Items', 'Open [DIRECTOR]', 'Status note']} rows={ms.map((m) => [m.key, m.done, m.total, m.cdOpen, m.status_note ?? '—'])} />}>
            <ProgressBars rows={ms.map((m) => ({ key: m.key, label: <><span className="mono text-accent mr-1.5">{m.key}</span>{m.title}</>, done: m.done, total: m.total, note: [m.status_note, m.cdOpen ? `${m.cdOpen} open [DIRECTOR]` : null].filter(Boolean).join(' · ') || undefined, href: `#/board?section=${m.key}` }))} />
          </ChartFrame>
          <div className="mt-4 space-y-1.5">{ms.filter((m) => m.proof_line).map((m) => <div key={m.key} className="text-[12px]"><span className="mono text-subtle mr-1.5">{m.key}</span><span className="text-muted">{m.proof_line}</span></div>)}</div>
        </Panel>
        <Panel title="Bands P0–P3">
          <ChartFrame title="Ticked items per band" table={<DataTable head={['Band', 'Ticked', 'Items', 'Note']} rows={bands.map((b) => [b.key, b.done, b.total, b.status_note ?? '—'])} />}>
            <ProgressBars rows={bands.map((b) => ({ key: b.key, label: <><span className="mono text-accent mr-1.5">{b.key}</span>{b.title}</>, done: b.done, total: b.total, note: b.status_note ?? undefined }))} />
          </ChartFrame>
        </Panel>
      </div>
      <Panel title="Scope history" subtitle="Cumulative ticks per section, from every committed version of BACKLOG.md plus live edits. Each section is its own small chart; items that already existed before the first commit are not dated.">
        {!withTicks.length ? <EmptyState title="No tick history yet" /> : (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {withTicks.map((s) => {
              const m = data.milestones.find((x) => x.key === s);
              const pts = cumulative(s);
              return (
                <ChartFrame key={s} title={`${s}${m ? ` · ${m.title}` : ''}`} subtitle={m ? `${m.done} of ${m.total} items ticked today` : undefined}
                  table={<DataTable head={['Day', 'Cumulative ticks']} rows={pts.map((p) => [p.label?.split(':')[0], p.y])} />}>
                  <StepLine points={pts} reference={m?.total} referenceLabel={m ? `${m.total} items` : undefined} yLabel={`${s} cumulative ticks`} height={110} />
                </ChartFrame>
              );
            })}
          </div>
        )}
      </Panel>
      <Panel title="Blockers and dependencies" subtitle="Unticked items with an open [DIRECTOR] decision or a 'blocked on' line in their own text" bodyClass="p-0">
        {!data.blockers.length ? <EmptyState title="No blocked items" /> : (
          <ul className="divide-y divide-[var(--border)]">{data.blockers.map((b) => (
            <li key={b.key}><a href={`#/board?item=${encodeURIComponent(b.key)}`} className="flex items-center gap-3 px-4 py-2 hover:bg-hover text-[13px]">
              {b.why.startsWith('open') ? <Gavel className="size-4 text-amber" aria-label="needs a DIRECTOR decision" /> : <Ban className="size-4 text-warn" aria-label="blocked" />}
              <Badge className="mono">{b.section}</Badge><span className="flex-1 truncate">{b.title}</span><span className="text-[12px] text-muted truncate max-w-[40%]">{b.why}</span>
            </a></li>
          ))}</ul>
        )}
      </Panel>
    </div>
  );
}
