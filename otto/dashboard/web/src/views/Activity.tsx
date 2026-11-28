import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Pause, Play, ArrowDownToLine, Filter, Bookmark, X, Layers } from 'lucide-react';
import { api, onLive, qs } from '../lib/api';
import { useApi, useLocalStorage, setParam, useRoute } from '../lib/hooks';
import { Badge, Button, EmptyState, ErrorState, PageHeader, Segmented, Skeleton, inputCls, cx, Tip } from '../components/ui';
import { EventLine, type ApiEvent } from '../components/events';
import { localDay, fmtDate, fmtNum } from '../lib/format';

interface Facets { sources: Array<{ value: string; n: number }>; types: Array<{ value: string; n: number }>; actors: Array<{ value: string; n: number }>; workstreams: Array<{ value: string; n: number }>; total: number }
type Group = 'time' | 'session' | 'workstream';

const PRESETS: Record<string, { label: string; excludeType?: string[]; type?: string[]; minSeverity?: string }> = {
  signal: { label: 'Signal', excludeType: ['claude.tool', 'claude.command', 'claude.file_edit', 'claude.prompt', 'memory.indexed'] },
  everything: { label: 'Everything' },
  problems: { label: 'Problems', minSeverity: 'warning' },
  agents: { label: 'Agents', type: ['claude', 'lock', 'memory'] },
  verification: { label: 'Verification', type: ['nightly', 'harness'] },
  app: { label: 'Watched app', type: ['app'] },
  changes: { label: 'Changes', type: ['git', 'file', 'backlog', 'doc'] },
};

export default function Activity() {
  const route = useRoute();
  const [preset, setPreset] = useLocalStorage<string>('ottomc.activity.preset', 'signal');
  const [source, setSource] = useState('');
  const [actor, setActor] = useState('');
  const [workstream, setWorkstream] = useState('');
  const [q, setQ] = useState('');
  const [group, setGroup] = useLocalStorage<Group>('ottomc.activity.group', 'time');
  const [follow, setFollow] = useState(true);
  const [events, setEvents] = useState<ApiEvent[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [pending, setPending] = useState<ApiEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [readMarker, setReadMarker] = useState<string | null>(null);
  const facets = useApi<Facets>('/api/events/facets');
  const scrollRef = useRef<HTMLDivElement>(null);

  const p = PRESETS[preset] ?? PRESETS.signal;
  const query = useMemo(() => qs({ source, actor, workstream, q, type: p.type, excludeType: p.excludeType, minSeverity: p.minSeverity, limit: 200 }), [source, actor, workstream, q, preset]);

  useEffect(() => { api.get<{ value: string | null }>('/api/ui-state/activity.readMarker').then((r) => setReadMarker(r.value)).catch(() => {}); }, []);
  useEffect(() => {
    setLoading(true); setPending([]);
    const t = setTimeout(() => api.get<{ events: ApiEvent[]; next: string | null }>(`/api/events${query}`).then((r) => { setEvents(r.events); setNext(r.next); setError(null); }).catch(setError).finally(() => setLoading(false)), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [query]);

  const matches = (e: ApiEvent) => {
    if (source && e.source !== source) return false;
    if (actor && e.actor !== actor) return false;
    if (workstream && e.workstream !== workstream) return false;
    if (p.type && !p.type.some((t) => e.type === t || e.type.startsWith(`${t}.`))) return false;
    if (p.excludeType && p.excludeType.some((t) => e.type.startsWith(t))) return false;
    if (p.minSeverity) { const r = { critical: 5, error: 4, warning: 3, notice: 2, info: 1 } as Record<string, number>; if ((r[e.severity] ?? 0) < r[p.minSeverity]) return false; }
    if (q && !`${e.title} ${e.summary ?? ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  };
  // live: new events either prepend (follow) or queue behind a "N new" pill - never yank the list while you read
  useEffect(() => onLive('event', (e: ApiEvent) => {
    if (!matches(e)) return;
    if (e.updated) { setEvents((xs) => xs.map((x) => (x.id === e.id ? e : x))); return; }
    const atTop = (scrollRef.current?.scrollTop ?? 0) < 40;
    if (follow && atTop) setEvents((xs) => (xs.some((x) => x.id === e.id) ? xs : [e, ...xs].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))));
    else setPending((xs) => (xs.some((x) => x.id === e.id) ? xs : [e, ...xs]));
  }), [follow, query]);

  const flush = () => { setEvents((xs) => [...pending, ...xs].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))); setPending([]); scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); };
  const loadMore = async () => { if (!next) return; const r = await api.get<{ events: ApiEvent[]; next: string | null }>(`/api/events${query}&before=${encodeURIComponent(next)}`); setEvents((xs) => [...xs, ...r.events]); setNext(r.next); };
  const markRead = () => { const v = new Date().toISOString(); setReadMarker(v); void api.put('/api/ui-state/activity.readMarker', { value: v }); };

  // flatten into rows: day headers + group headers + events (virtualised)
  const rows = useMemo(() => {
    const out: Array<{ kind: 'day'; label: string } | { kind: 'group'; label: string; n: number } | { kind: 'ev'; ev: ApiEvent } | { kind: 'marker' }> = [];
    if (group === 'time') {
      let day = '';
      let markerPlaced = false;
      for (const ev of events) {
        if (!markerPlaced && readMarker && ev.ingestedAt <= readMarker && ev.occurredAt <= readMarker) { out.push({ kind: 'marker' }); markerPlaced = true; }
        const d = localDay(ev.occurredAt);
        if (d !== day) { out.push({ kind: 'day', label: fmtDate(ev.occurredAt) }); day = d; }
        out.push({ kind: 'ev', ev });
      }
    } else {
      const key = (e: ApiEvent) => group === 'session' ? (e.payload?.sessionId ? `Session ${String(e.payload.sessionId).slice(0, 8)}` : 'No session') : (e.workstream ?? 'No workstream');
      const m = new Map<string, ApiEvent[]>();
      for (const e of events) { const k = key(e); m.set(k, [...(m.get(k) ?? []), e]); }
      for (const [k, list] of m) { out.push({ kind: 'group', label: k, n: list.length }); list.forEach((ev) => out.push({ kind: 'ev', ev })); }
    }
    return out;
  }, [events, group, readMarker]);

  const v = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: (i) => (rows[i].kind === 'ev' ? 54 : 34), overscan: 12 });
  const selected = route.params.get('event');

  return (
    <div className="flex flex-col h-[calc(100vh-7rem)]">
      <PageHeader title="Live Activity" subtitle={<>Every source, one timeline. {facets.data && <>{fmtNum(facets.data.total)} events recorded.</>} New events never move the list while you read.</>}
        actions={<>
          <Tip label={follow ? 'Pause following: new events queue behind a pill' : 'Follow live: new events appear at the top when you are there'}><Button size="sm" variant={follow ? 'subtle' : 'secondary'} icon={follow ? <Pause className="size-3.5" /> : <Play className="size-3.5" />} onClick={() => setFollow(!follow)}>{follow ? 'Following' : 'Paused'}</Button></Tip>
          <Button size="sm" variant="ghost" icon={<Bookmark className="size-3.5" />} onClick={markRead}>Mark all read</Button>
        </>} />
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Segmented label="Preset" value={preset} onChange={setPreset} options={Object.entries(PRESETS).map(([k, x]) => ({ value: k, label: x.label }))} />
        <Segmented label="Group by" value={group} onChange={setGroup} options={[{ value: 'time', label: 'Time' }, { value: 'session', label: 'Session' }, { value: 'workstream', label: 'Workstream' }]} />
        <div className="flex items-center gap-2 flex-1 min-w-[260px]">
          <Filter className="size-3.5 text-subtle" aria-hidden />
          <input aria-label="Filter text" className={cx(inputCls, 'max-w-[240px]')} placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Source" className={cx(inputCls, 'max-w-[170px]')} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All sources</option>{facets.data?.sources.map((s) => <option key={s.value} value={s.value}>{s.value} ({s.n})</option>)}
          </select>
          <select aria-label="Actor" className={cx(inputCls, 'max-w-[150px]')} value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">All actors</option>{facets.data?.actors.map((s) => <option key={s.value} value={s.value}>{s.value} ({s.n})</option>)}
          </select>
          <select aria-label="Workstream" className={cx(inputCls, 'max-w-[170px]')} value={workstream} onChange={(e) => setWorkstream(e.target.value)}>
            <option value="">All workstreams</option>{facets.data?.workstreams.map((s) => <option key={s.value} value={s.value}>{s.value} ({s.n})</option>)}
          </select>
          {(source || actor || workstream || q) && <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => { setSource(''); setActor(''); setWorkstream(''); setQ(''); }}>Clear</Button>}
        </div>
      </div>

      <div className="panel relative flex-1 min-h-0 flex flex-col">
        {pending.length > 0 && (
          <button type="button" onClick={flush} className="absolute left-1/2 -translate-x-1/2 top-2 z-10 inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-accent text-accent-fg text-[12px] font-medium shadow-float animate-pop cursor-pointer">
            <ArrowDownToLine className="size-3.5 rotate-180" aria-hidden />{pending.length} new — show
          </button>
        )}
        {error && <div className="p-4"><ErrorState error={error} /></div>}
        {loading ? <div className="p-4"><Skeleton lines={12} /></div> : events.length === 0 ? (
          <EmptyState icon={<Layers className="size-6" />} title="No events match" detail="Try the Everything preset, or clear filters. If sources are disconnected, their setup steps are in Settings → Sources." />
        ) : (
          <div ref={scrollRef} className="flex-1 overflow-y-auto scroll-thin" role="region" aria-busy={loading} aria-label="Activity timeline">
            <div style={{ height: v.getTotalSize(), position: 'relative' }}>
              {v.getVirtualItems().map((vi) => {
                const r = rows[vi.index];
                return (
                  <div key={vi.key} data-index={vi.index} ref={v.measureElement} style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vi.start}px)` }}>
                    {r.kind === 'day' && <div className="sticky top-0 px-4 py-1.5 text-[11.5px] font-semibold text-subtle bg-surface border-b hairline">{r.label}</div>}
                    {r.kind === 'group' && <div className="px-4 py-1.5 text-[12px] font-semibold text-muted bg-surface-2 border-b hairline flex">{r.label}<Badge className="ml-auto">{r.n}</Badge></div>}
                    {r.kind === 'marker' && <div className="flex items-center gap-2 px-4 py-1 text-[11px] text-accent"><span className="h-px flex-1 bg-accent/50" />Read up to here — resume above<span className="h-px flex-1 bg-accent/50" /></div>}
                    {r.kind === 'ev' && <div className="border-b hairline"><EventLine ev={r.ev} onOpen={(id) => setParam('event', id)} unread={!!readMarker && r.ev.ingestedAt > readMarker} selected={selected === r.ev.id} /></div>}
                  </div>
                );
              })}
            </div>
            {next && <div className="p-3 text-center"><Button size="sm" onClick={loadMore}>Load older events</Button></div>}
          </div>
        )}
      </div>
    </div>
  );
}
