import { useState } from 'react';
import { useApi } from '../../lib/hooks';
import { Time, cx } from '../../components/ui';

// What OTTO learned: memory files on the left, every revision Mission Control has seen on the right.

export function MemoryLedger({ focus }: { focus: string | null }) {
  const { data } = useApi<{ files: Array<{ path: string; name: string; description: string | null; type: string | null; last_changed: string; first_seen: string; deleted: number; revisions: number }>; note: string }>('/api/agents/memory', { refreshOn: ['ingest'] });
  const [open, setOpen] = useState<string | null>(focus);
  const revs = useApi<{ revisions: Array<{ id: number; at: string; content: string | null; change: string }> }>(open ? `/api/agents/memory/revisions?path=${encodeURIComponent(open)}` : null);
  return (
    <section aria-label="What OTTO learned" className="ag-section">
      <header className="ag-head"><h2 className="ag-label">What OTTO learned</h2><span className="ag-rule" aria-hidden /><span className="ag-annot">{data?.note}</span></header>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] gap-x-10">
        <ul className="ag-mem scroll-thin">
          {data?.files.map((f) => (
            <li key={f.path}>
              <button type="button" onClick={() => setOpen(f.path)} className={cx('ag-mem-item', open === f.path && 'is-on')} aria-pressed={open === f.path}>
                <span className="flex items-baseline gap-2"><span className="ag-mem-name">{f.name}</span>{f.type && <span className="ag-mem-type">{f.type}</span>}{f.deleted ? <span className="ag-mem-type text-warn">removed</span> : null}</span>
                <span className="ag-mem-desc">{f.description}</span>
                <span className="ag-mem-meta">changed <Time iso={f.last_changed} /> · {f.revisions} revision{f.revisions === 1 ? '' : 's'}</span>
              </button>
            </li>
          ))}
        </ul>
        <div tabIndex={0} role="region" aria-label="Memory file revisions" className="ag-mem-revs scroll-thin">
          {!open ? <p className="ag-na">Pick a memory file to see its content and every revision Mission Control has seen.</p> : revs.data?.revisions.map((r) => (
            <div key={r.id} className="mb-6">
              <div className="ag-mem-meta mb-1.5"><span className={cx('ag-mem-type', (r.change === 'modified' || r.change === 'created') && 'is-change')}>{r.change}</span> <Time iso={r.at} /></div>
              {r.content ? <pre className="ag-pre mono">{r.content}</pre> : <p className="ag-na">(no content — file removed)</p>}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
