import { useMemo } from 'react';
import { Library, Archive, FileText, History, Table2, Eye, Brain, HelpCircle } from 'lucide-react';
import { useApi, useRoute, setParam } from '../lib/hooks';
import { Badge, EmptyState, ErrorState, PageHeader, Panel, Segmented, ServerMarkdown, Skeleton, Time, cx } from '../components/ui';

interface DocMeta { path: string; taken_at: string; snapshots: number; archive: boolean; authority: boolean; lastCommit: { hash: string; author_name: string; committed_at: string; subject: string } | null }
interface DocContent { path: string; takenAt: string; sha256: string; archive: boolean; html: string; sections: Array<{ ord: number; level: number; heading: string; anchor: string; tags: string[]; lines: [number, number] }>; history: Array<{ hash: string; author_name: string; committed_at: string; subject: string; additions: number; deletions: number }>; snapshots: Array<{ sha256: string; taken_at: string }> }
interface Registers { placeholders: { heading: string; line: number; rows: string[][] } | null; contradictions: { heading: string; line: number; rows: string[][] } | null; bibleTagCounts: Record<string, number>; references: Array<{ heading: string; level: number; tags: string[]; line: number }>; placeholderUses: string[] }

const TAG_TONE: Record<string, 'ok' | 'notice' | 'magenta' | 'accent' | 'neutral' | 'err' | 'info' | 'amber'> = {
  CANON: 'ok', DRAFT: 'notice', ABSURD: 'magenta', 'GAME ONE SHIPS': 'accent', OPEN: 'neutral', REVERSED: 'err', OBSERVED: 'ok', 'FROM MEMORY': 'amber', 'NO FOOTAGE': 'neutral', delegated: 'info',
};
const TAG_ICON: Record<string, JSX.Element> = { OBSERVED: <Eye className="size-3" />, 'FROM MEMORY': <Brain className="size-3" />, 'NO FOOTAGE': <HelpCircle className="size-3" /> };
export function StatusTag({ t }: { t: string }) { return <Badge tone={TAG_TONE[t] ?? 'neutral'} icon={TAG_ICON[t]}>{t}</Badge>; }

export default function Knowledge() {
  const route = useRoute();
  const tab = route.params.get('tab') ?? 'docs';
  const sectionParam = route.params.get('section');
  // search links arrive as section=<path>#<anchor>-<ord>
  const path = route.params.get('doc') ?? (sectionParam?.includes('#') ? sectionParam.split('#')[0] : 'CLAUDE.md');
  const section = sectionParam?.includes('#') ? sectionParam.split('#')[1] : sectionParam;
  return (
    <div>
      <PageHeader title="Bible & Knowledge" subtitle="The project's authority documents as they are on disk, with status tags, registers and change history. docs/archive is history — shown, labelled, never current truth."
        actions={<Segmented label="Knowledge section" value={tab} onChange={(v) => setParam('tab', v)} options={[{ value: 'docs', label: 'Documents' }, { value: 'registers', label: 'Registers & tags' }]} />} />
      {tab === 'docs' ? <Docs path={path} section={section} /> : <RegistersView />}
    </div>
  );
}

function Docs({ path, section }: { path: string; section: string | null }) {
  const list = useApi<{ docs: DocMeta[] }>('/api/docs', { refreshOn: ['ingest'] });
  const doc = useApi<DocContent>(`/api/docs/content?path=${encodeURIComponent(path)}${section ? `&section=${encodeURIComponent(section)}` : ''}`, { refreshOn: ['ingest'], debounceMs: 2000 });
  const groups = useMemo(() => {
    const d = list.data?.docs ?? [];
    return [
      { label: 'Authority', items: d.filter((x) => x.authority) },
      { label: 'Handoffs', items: d.filter((x) => !x.authority && !x.archive) },
      { label: 'Archive (history)', items: d.filter((x) => x.archive) },
    ];
  }, [list.data]);
  const go = (p: string, s?: string) => { const q = new URLSearchParams({ tab: 'docs', doc: p, ...(s ? { section: s } : {}) }); window.location.hash = `#/knowledge?${q}`; };
  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_280px]">
      <nav aria-label="Documents" className="panel p-2 self-start lg:sticky lg:top-16 max-h-[calc(100vh-6rem)] overflow-y-auto scroll-thin">
        {list.loading ? <Skeleton /> : groups.map((g) => g.items.length > 0 && (
          <div key={g.label} className="mb-2">
            <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-subtle">{g.label}</div>
            {g.items.map((d) => (
              <button key={d.path} type="button" onClick={() => go(d.path)} aria-current={d.path === path} className={cx('w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left text-[12.5px] hover:bg-hover cursor-pointer', d.path === path && 'bg-accent-soft text-fg')}>
                {d.archive ? <Archive className="size-3.5 text-amber shrink-0" aria-hidden /> : <FileText className="size-3.5 text-muted shrink-0" aria-hidden />}
                <span className="truncate flex-1">{d.path.replace(/^docs\/(archive|handoffs)\//, '')}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>

      <article className="panel min-w-0">
        {doc.error ? <div className="p-4"><ErrorState error={doc.error} /></div> : doc.loading || !doc.data ? <div className="p-6"><Skeleton lines={14} /></div> : (
          <>
            <header className="px-6 py-3 border-b hairline flex flex-wrap items-center gap-2">
              <Library className="size-4 text-muted" aria-hidden />
              <span className="mono text-[13px]">{doc.data.path}</span>
              {doc.data.archive && <Badge tone="amber" icon={<Archive className="size-3" />}>ARCHIVE — not current truth</Badge>}
              {section && <button type="button" className="text-[12px] text-accent underline cursor-pointer" onClick={() => go(path)}>whole document</button>}
              <span className="ml-auto text-[11.5px] text-subtle">snapshot <Time iso={doc.data.takenAt} /> · sha256 {doc.data.sha256.slice(0, 12)}</span>
            </header>
            <div className="px-6 py-5 overflow-x-auto"><ServerMarkdown html={doc.data.html} /></div>
          </>
        )}
      </article>

      <aside className="space-y-4 lg:col-span-2 xl:col-span-1">
        {doc.data && (
          <Panel title="Sections" bodyClass="p-2">
            <ul className="max-h-[48vh] overflow-y-auto scroll-thin">
              {doc.data.sections.map((s) => (
                <li key={s.anchor}>
                  <button type="button" onClick={() => go(path, s.anchor)} className={cx('w-full text-left px-2 py-1 rounded-md hover:bg-hover cursor-pointer text-[12px]', section === s.anchor && 'bg-accent-soft')} style={{ paddingLeft: 8 + (s.level - 1) * 10 }}>
                    <span className="block truncate">{s.heading.replace(/[✅📝🔥🎯⬜⛔👁️🧠❓]/gu, '').trim()}</span>
                    {s.tags.length > 0 && <span className="flex flex-wrap gap-1 mt-0.5">{s.tags.map((t) => <StatusTag key={t} t={t} />)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {doc.data && (
          <Panel title={<span className="flex items-center gap-1.5"><History className="size-3.5" aria-hidden />When it changed, and by whom</span>} bodyClass="p-0">
            {doc.data.history.length === 0 ? <div className="px-4 py-3 text-[12.5px] text-subtle">No commits touch this file (it may be untracked).</div> : (
              <ul className="divide-y divide-[var(--border)] max-h-72 overflow-y-auto scroll-thin">{doc.data.history.map((h) => (
                <li key={h.hash}><a href={`#/git?commit=${h.hash}`} className="block px-4 py-1.5 hover:bg-hover text-[12px]"><div className="truncate">{h.subject}</div><div className="text-subtle">{h.author_name} · <Time iso={h.committed_at} /> · <span className="text-ok">+{h.additions}</span> <span className="text-err">−{h.deletions}</span></div></a></li>
              ))}</ul>
            )}
            <div className="px-4 py-2 text-[11px] text-subtle border-t hairline">{doc.data.snapshots.length} content snapshot(s) kept by Mission Control.</div>
          </Panel>
        )}
      </aside>
    </div>
  );
}

function RegistersView() {
  const { data, error, loading } = useApi<Registers>('/api/docs/registers', { refreshOn: ['ingest'] });
  if (error) return <ErrorState error={error} />;
  if (loading || !data) return <Skeleton lines={10} />;
  const Table = ({ reg, title }: { reg: Registers['placeholders']; title: string }) => (
    <Panel title={<span className="flex items-center gap-1.5"><Table2 className="size-3.5" aria-hidden />{title}</span>} subtitle={reg ? `00_BIBLE.md line ${reg.line} · ${reg.heading}` : undefined} bodyClass="p-0">
      {!reg || reg.rows.length < 2 ? <EmptyState title="Register not found in 00_BIBLE.md" /> : (
        <div className="overflow-x-auto scroll-thin">
          <table className="w-full text-[12.5px] min-w-[640px]">
            <thead><tr className="text-left text-subtle border-b hairline">{reg.rows[0].map((h, i) => <th key={i} className="px-4 py-1.5 font-medium">{h}</th>)}</tr></thead>
            <tbody>{reg.rows.slice(1).map((r, i) => <tr key={i} className="border-b hairline last:border-0 align-top">{r.map((c, k) => <td key={k} className="px-4 py-2">{c.replace(/\*\*/g, '')}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Bible status tags">
          <div className="flex flex-wrap gap-2">{Object.entries(data.bibleTagCounts).map(([t, n]) => <span key={t} className="flex items-center gap-1.5"><StatusTag t={t} /><span className="text-[12px] tnum text-muted">× {n} sections</span></span>)}</div>
          <p className="text-[11.5px] text-subtle mt-3">Build only from CANON and GAME ONE SHIPS. ABSURD is vision with no authority (00_BIBLE §0).</p>
        </Panel>
        <Panel title="Placeholders used in the bible" subtitle="Names the DIRECTOR still owns — the app never invents them">
          <div className="flex flex-wrap gap-1.5">{data.placeholderUses.map((p) => <Badge key={p} tone="amber" className="mono">{p}</Badge>)}</div>
        </Panel>
      </div>
      <Table reg={data.placeholders} title="§17 Placeholder register" />
      <Table reg={data.contradictions} title="§18 Contradiction register" />
      <Panel title="00_REFERENCES.md — evidence status per reference" bodyClass="p-0">
        <ul className="divide-y divide-[var(--border)]">{data.references.filter((r) => r.level >= 2).map((r, i) => (
          <li key={i} className="flex items-center gap-2 px-4 py-1.5 text-[12.5px]" style={{ paddingLeft: 16 + (r.level - 2) * 16 }}>
            <span className="flex-1 truncate">{r.heading.replace(/[👁️🧠❓]/gu, '').replace(/(OBSERVED|FROM MEMORY|NO FOOTAGE).*$/, '').trim()}</span>
            {r.tags.map((t) => <StatusTag key={t} t={t} />)}
            <span className="text-[11px] text-subtle">:{r.line}</span>
          </li>
        ))}</ul>
      </Panel>
    </div>
  );
}
