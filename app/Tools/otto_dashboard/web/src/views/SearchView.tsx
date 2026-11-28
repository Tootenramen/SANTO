import { useEffect, useState } from 'react';
import { Search as SearchIcon, Archive } from 'lucide-react';
import { api } from '../lib/api';
import { useRoute, setParam } from '../lib/hooks';
import { Badge, Button, EmptyState, ErrorState, PageHeader, Skeleton, Snippet, Time, inputCls, cx } from '../components/ui';
import { fmtNum } from '../lib/format';

interface Result { kind: string; ref: string; title: string; at: string | null; snippet: string; link: string; archive?: boolean }
interface Res { query: string; results: Result[]; total: number; byKind?: Record<string, number> }

const KIND_LABEL: Record<string, string> = { event: 'Events', commit: 'Commits', backlog: 'Backlog', decision: 'Decisions', journal: 'Journal', doc: 'Docs', artifact: 'Artifacts', session: 'Sessions', memory: 'Memory', nightly: 'Nightlies', report: 'Reports', cardnote: 'Card notes' };
const PAGE = 50;

export default function SearchView() {
  const route = useRoute();
  const q = route.params.get('q') ?? '';
  const kind = route.params.get('kind') ?? '';
  const [input, setInput] = useState(q);
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Res | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => setInput(q), [q]);
  useEffect(() => setOffset(0), [q, kind]);
  useEffect(() => {
    if (q.trim().length < 2) { setData(null); return; }
    setLoading(true);
    api.get<Res>(`/api/search?q=${encodeURIComponent(q)}&limit=${PAGE}&offset=${offset}${kind ? `&kinds=${kind}` : ''}`).then((r) => { setData(r); setError(null); }).catch(setError).finally(() => setLoading(false));
  }, [q, kind, offset]);
  return (
    <div>
      <PageHeader title="Search" subtitle="Full-text search across events, journal, backlog, commits, sessions, decisions, log lines, docs and artifacts. Every result links to its evidence." />
      <form role="search" onSubmit={(e) => { e.preventDefault(); setParam('q', input.trim() || null); }} className="flex gap-2 max-w-2xl mb-4">
        <div className="relative flex-1"><SearchIcon className="size-4 text-subtle absolute left-2.5 top-2" aria-hidden /><input aria-label="Search everything" autoFocus className={cx(inputCls, 'pl-8 h-9')} value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. a function name, a decision, a commit message…" /></div>
        <Button type="submit" variant="primary">Search</Button>
      </form>
      {data?.byKind && (
        <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label="Filter by kind">
          <button type="button" onClick={() => setParam('kind', null)} aria-pressed={!kind} className={cx('h-7 px-2.5 rounded-full text-[12px] border cursor-pointer', !kind ? 'bg-accent-soft text-accent border-accent/40' : 'border-line text-muted hover:text-fg')}>All {fmtNum(Object.values(data.byKind).reduce((a, b) => a + b, 0))}</button>
          {Object.entries(data.byKind).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
            <button key={k} type="button" onClick={() => setParam('kind', k)} aria-pressed={kind === k} className={cx('h-7 px-2.5 rounded-full text-[12px] border cursor-pointer', kind === k ? 'bg-accent-soft text-accent border-accent/40' : 'border-line text-muted hover:text-fg')}>{KIND_LABEL[k] ?? k} {fmtNum(n)}</button>
          ))}
        </div>
      )}
      {error && <ErrorState error={error} />}
      {q.trim().length < 2 ? <div className="panel"><EmptyState icon={<SearchIcon className="size-6" />} title="Type at least two characters" detail="Tip: Ctrl+K searches from anywhere." /></div>
        : loading && !data ? <Skeleton lines={10} /> : data && !data.results.length ? <div className="panel"><EmptyState title={`No matches for "${q}"`} detail="Search covers what Mission Control has indexed. Disconnected sources contribute nothing until they reconnect." /></div>
        : data && (
          <>
            <ol className="panel divide-y divide-[var(--border)]">
              {data.results.map((r) => (
                <li key={`${r.kind}:${r.ref}`}>
                  <a href={r.link} className="block px-4 py-3 hover:bg-hover">
                    <div className="flex items-center gap-2 mb-0.5"><Badge>{KIND_LABEL[r.kind] ?? r.kind}</Badge>{r.archive && <Badge tone="amber" icon={<Archive className="size-3" />}>archive — not current truth</Badge>}<span className="text-[13px] font-medium truncate flex-1">{r.title}</span>{r.at && <Time iso={r.at} className="text-[11.5px] text-subtle" />}</div>
                    <div className="text-[12.5px] text-muted line-clamp-2"><Snippet text={r.snippet} /></div>
                  </a>
                </li>
              ))}
            </ol>
            <div className="flex items-center justify-center gap-2 mt-4">
              <Button size="sm" disabledReason={offset === 0 ? 'first page' : null} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Button>
              <span className="text-[12px] text-muted tnum">{offset + 1}–{offset + data.results.length} of {fmtNum(kind && data.byKind ? data.byKind[kind] ?? data.total : data.total)}</span>
              <Button size="sm" disabledReason={data.results.length < PAGE ? 'last page' : null} onClick={() => setOffset(offset + PAGE)}>Next</Button>
            </div>
          </>
        )}
    </div>
  );
}
