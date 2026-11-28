import { useEffect, useMemo, useState } from 'react';
import { Component as Lumina, type LuminaSlide } from '@/components/shadcn/lumina-interactive-list';
import { Images, Folder, AlertTriangle, FileText, Archive, Film, Database, HardDriveDownload, Save } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useRoute, setParam } from '../lib/hooks';
import { Badge, Button, Drawer, EmptyState, ErrorState, PageHeader, Segmented, Skeleton, Time, inputCls, cx, useToast, Field, StateBadge } from '../components/ui';
import { EventLine, type ApiEvent } from '../components/events';
import { fmtBytes, fmtNum } from '../lib/format';

interface Artifact { id: string; path: string; folder: string; kind: string; ext: string; size: number; mtime_ms: number; sha256: string | null; hash_note: string | null; width: number | null; height: number | null; suspect: number; suspect_reason: string | null; captured_at: string; task: string; caption: string | null; tags_json: string | null }
interface List { total: number; artifacts: Artifact[]; folders: Array<{ task: string; n: number; suspect: number; last: number }>; kinds: Array<{ kind: string; n: number }>; source: { state: string; detail: string | null; lastSuccessAt: string | null } | null }

const KIND_ICON: Record<string, JSX.Element> = { still: <Images className="size-3.5" />, contact_sheet: <Images className="size-3.5" />, video: <Film className="size-3.5" />, log: <FileText className="size-3.5" />, report: <FileText className="size-3.5" />, doc: <FileText className="size-3.5" />, backup: <Archive className="size-3.5" />, data: <Database className="size-3.5" />, other: <FileText className="size-3.5" /> };
const PAGE = 120;

export default function Artifacts() {
  const route = useRoute();
  const folder = route.params.get('folder') ?? '';
  const suspect = route.params.get('suspect') === '1';
  const kind = route.params.get('kind') ?? 'visual';
  const id = route.params.get('id');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [folder, suspect, kind, q]);
  const kinds = kind === 'visual' ? 'still,contact_sheet,video' : kind === 'all' ? '' : kind;
  const url = `/api/artifacts?${new URLSearchParams({ ...(kinds ? { kind: kinds } : {}), ...(folder ? { folder } : {}), ...(suspect ? { suspect: '1' } : {}), ...(q ? { q } : {}), limit: String(PAGE), offset: String(offset) })}`;
  const { data, error, loading } = useApi<List>(url, { refreshOn: ['ingest'], debounceMs: 3000 });
  const visual = kind === 'visual' || kind === 'still' || kind === 'contact_sheet';
  return (
    <div>
      <PageHeader title="Artifacts" subtitle="Stills, contact sheets, logs, reports and backups from the evidence drive. Thumbnails are generated copies in the app cache; originals are never modified." />
      {!folder && !suspect && !q && <LatestCaptures />}
      {data?.source && data.source.state !== 'connected' && (
        <div role="status" className="mb-3 flex items-center gap-2 border-l-2 border-warn bg-warn-soft px-3 py-2 text-[12.5px] text-warn"><HardDriveDownload className="size-4" aria-hidden /><StateBadge state={data.source.state} />{data.source.detail} Previews are unavailable; the indexed history below is intact.</div>
      )}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Segmented label="Kind" value={kind} onChange={(v) => setParam('kind', v)} options={[{ value: 'visual', label: 'Visuals' }, { value: 'log', label: 'Logs' }, { value: 'report', label: 'Reports' }, { value: 'backup', label: 'Backups' }, { value: 'all', label: 'All' }]} />
        <label className="flex items-center gap-1.5 text-[12.5px] cursor-pointer"><input type="checkbox" checked={suspect} onChange={(e) => setParam('suspect', e.target.checked ? '1' : null)} /><AlertTriangle className="size-3.5 text-warn" aria-hidden />Suspect only</label>
        <input aria-label="Filter by file name" className={cx(inputCls, 'max-w-xs')} placeholder="Filter by name…" value={q} onChange={(e) => setQ(e.target.value)} />
        {folder && <Button size="sm" variant="ghost" onClick={() => setParam('folder', null)}>Folder: {folder} ✕</Button>}
        {data && <span className="ml-auto text-[12px] text-subtle tnum">{fmtNum(data.total)} match{data.total === 1 ? '' : 'es'}</span>}
      </div>
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label="Evidence folders" className="panel p-2 self-start max-h-[calc(100vh-12rem)] overflow-y-auto scroll-thin lg:sticky lg:top-16">
          <button type="button" onClick={() => setParam('folder', null)} className={cx('w-full text-left px-2 py-1.5 rounded-md text-[12.5px] hover:bg-hover cursor-pointer', !folder && 'bg-accent-soft')}>All folders</button>
          {data?.folders.map((f) => (
            <button key={f.task} type="button" onClick={() => setParam('folder', f.task)} className={cx('w-full flex items-center gap-1.5 px-2 py-1.5 rounded-md text-left text-[12.5px] hover:bg-hover cursor-pointer', folder === f.task && 'bg-accent-soft')}>
              <Folder className="size-3.5 text-muted shrink-0" aria-hidden /><span className="truncate flex-1">{f.task || '(top level)'}</span>
              {f.suspect > 0 && <AlertTriangle className="size-3 text-warn" aria-label={`${f.suspect} suspect`} />}<span className="text-[11px] text-subtle tnum">{f.n}</span>
            </button>
          ))}
        </nav>
        <div className="min-w-0">
          {error && <ErrorState error={error} />}
          {loading && !data ? <Skeleton lines={10} /> : !data?.artifacts.length ? <div className="panel"><EmptyState icon={<Images className="size-6" />} title="No artifacts match" detail="Evidence is indexed from <EVIDENCE_DIR>. Stills from nightlies, lookdev and parity runs appear here." /></div> : visual ? (
            <ul className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(220px,1fr))]">
              {data.artifacts.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setParam('id', a.id)} className={cx('group block w-full text-left panel overflow-hidden cursor-pointer transition-base hover:border-line-strong', !!a.suspect && 'border-warn/60', id === a.id && 'ring-2 ring-accent')}>
                    <div className="relative aspect-video bg-black">
                      {a.kind === 'video' ? <div className="absolute inset-0 flex items-center justify-center text-subtle"><Film className="size-6" /></div>
                        : <img src={`/api/artifacts/${a.id}/thumb`} alt={`${a.path.split(/[\\/]/).pop()}, ${a.width}×${a.height}${a.suspect ? ', flagged suspect' : ''}`} loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-contain" />}
                      {a.suspect ? <span className="absolute top-1.5 left-1.5"><Badge tone="warn" icon={<AlertTriangle className="size-3" />}>SUSPECT</Badge></span> : null}
                    </div>
                    <div className="px-2.5 py-1.5">
                      <div className="text-[12px] truncate">{a.path.split(/[\\/]/).pop()}</div>
                      <div className="text-[11px] text-subtle tnum">{a.width && a.height ? `${a.width}×${a.height}` : '—'} · {fmtBytes(a.size)} · {a.folder}</div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="panel divide-y divide-[var(--border)]">
              {data.artifacts.map((a) => (
                <button key={a.id} type="button" onClick={() => setParam('id', a.id)} className={cx('w-full flex items-center gap-3 px-4 py-2 text-left hover:bg-hover cursor-pointer text-[12.5px]', id === a.id && 'bg-accent-soft')}>
                  <span className="text-muted">{KIND_ICON[a.kind] ?? KIND_ICON.other}</span>
                  <span className="mono truncate flex-1">{a.folder ? `${a.folder}/` : ''}{a.path.split(/[\\/]/).pop()}</span>
                  <Badge>{a.kind}</Badge><span className="tnum text-muted w-20 text-right">{fmtBytes(a.size)}</span><Time iso={a.captured_at} className="text-subtle w-24 text-right" />
                </button>
              ))}
            </div>
          )}
          {data && data.total > PAGE && (
            <div className="flex items-center justify-center gap-2 mt-4">
              <Button size="sm" disabledReason={offset === 0 ? 'first page' : null} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Button>
              <span className="text-[12px] text-muted tnum">{offset + 1}–{Math.min(offset + PAGE, data.total)} of {fmtNum(data.total)}</span>
              <Button size="sm" disabledReason={offset + PAGE >= data.total ? 'last page' : null} onClick={() => setOffset(offset + PAGE)}>Next</Button>
            </div>
          )}
        </div>
      </div>
      <Drawer open={!!id} onOpenChange={(v) => !v && setParam('id', null)} title="Artifact" width="max-w-3xl">{id && <Detail id={id} />}</Drawer>
    </div>
  );
}

/** Cinematic viewer of the newest real captures (never stock imagery). Suspect stills are excluded. */
function LatestCaptures() {
  const { data } = useApi<{ artifacts: Artifact[] }>('/api/artifacts?kind=still,contact_sheet&limit=120');
  const slides = useMemo<LuminaSlide[]>(() => {
    const ok = (data?.artifacts ?? []).filter((a) => !a.suspect && (a.width ?? 0) >= 800 && (a.height ?? 0) >= 400);
    const picked: Artifact[] = [];
    const perFolder = new Map<string, number>();
    for (const a of ok) { const n = perFolder.get(a.folder) ?? 0; if (n < 2) { picked.push(a); perFolder.set(a.folder, n + 1); } if (picked.length >= 6) break; }
    return picked.map((a) => {
      const name = a.path.split(/[\\/]/).pop()!.replace(/\.\w+$/, '');
      return {
        id: a.id, media: `/api/artifacts/${a.id}/file`,
        title: name.replace(/^still_/, '').replace(/^\d{6}_/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40),
        eyebrow: `${a.folder.split('/')[0].replace(/_/g, ' ')} · ${a.width}×${a.height}`,
        description: <>Captured file, modified {new Date(a.mtime_ms).toLocaleString()} · <a href={`#/artifacts?id=${a.id}`}>open the evidence</a></>,
      };
    });
  }, [data]);
  if (slides.length < 2) return null;
  return <div className="mb-5"><Lumina slides={slides} height={440} label="Latest captures" /></div>;
}

function Detail({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<{ artifact: Artifact & { tags: string[] }; events: ApiEvent[]; commits: Array<{ hash: string; subject: string; committed_at: string; method: string; detail: string | null }>; nightly: { id: string; stamp: string; verdict: string | null; commit_ref: string | null } | null; available: boolean }>(`/api/artifacts/${id}`);
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState('');
  const toast = useToast();
  useEffect(() => { if (data) { setCaption(data.artifact.caption ?? ''); setTags(data.artifact.tags.join(', ')); } }, [data]);
  if (error) return <div className="p-4"><ErrorState error={error} /></div>;
  if (loading || !data) return <div className="p-4"><Skeleton lines={10} /></div>;
  const a = data.artifact;
  const isImg = ['.png', '.jpg', '.jpeg', '.webp', '.bmp'].includes(a.ext);
  const isText = ['.log', '.md', '.txt', '.json', '.csv'].includes(a.ext);
  const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="grid grid-cols-[120px_1fr] gap-3 py-1.5 border-b hairline text-[12.5px]"><dt className="text-subtle">{k}</dt><dd className="min-w-0 break-all">{v}</dd></div>;
  return (
    <div className="p-4 space-y-4">
      {a.suspect ? <div role="alert" className="flex items-start gap-2 border-l-2 border-warn bg-warn-soft px-3 py-2 text-[12.5px]"><AlertTriangle className="size-4 text-warn shrink-0 mt-0.5" aria-hidden /><div><div className="font-medium text-warn">Suspect evidence</div><div className="text-muted">{a.suspect_reason}. Do not treat this still as a valid capture of the scene.</div></div></div> : null}
      {data.available && isImg && <a href={`/api/artifacts/${a.id}/file`} target="_blank" rel="noopener noreferrer" className="block rounded-lg overflow-hidden border hairline bg-black"><img src={`/api/artifacts/${a.id}/file`} alt={a.caption || a.path.split(/[\\/]/).pop()} className="w-full max-h-[60vh] object-contain" /></a>}
      {data.available && a.ext === '.mp4' && <video controls preload="metadata" className="w-full rounded-lg border hairline bg-black" src={`/api/artifacts/${a.id}/file`} />}
      {data.available && isText && a.size < 5 * 1024 * 1024 && <a className="text-[12.5px] text-accent underline" href={`/api/artifacts/${a.id}/file`} target="_blank" rel="noopener noreferrer">Open the text file</a>}
      {!data.available && <div className="text-[12.5px] text-warn">The file cannot be read right now (evidence drive unmounted or the file moved). Its record is kept.</div>}
      <dl>
        <Row k="Path" v={<span className="mono text-[11.5px]">{a.path}</span>} />
        <Row k="Kind" v={a.kind} />
        <Row k="Size" v={`${fmtBytes(a.size)} (${fmtNum(a.size)} bytes)`} />
        {a.width && <Row k="Dimensions" v={`${a.width} × ${a.height} (read from the image header)`} />}
        <Row k="sha256" v={a.sha256 ? <span className="mono text-[11px]">{a.sha256}</span> : <span className="text-subtle">{a.hash_note ?? 'pending'}</span>} />
        <Row k="File time" v={<><Time iso={a.captured_at} /> <span className="text-subtle">— file modification time; capture time is not recorded separately</span></>} />
        {data.nightly && <Row k="Nightly" v={<a className="text-accent underline" href={`#/verification?nightly=${data.nightly.id}`}>{data.nightly.stamp} {data.nightly.verdict}</a>} />}
      </dl>
      {data.commits.length > 0 && <div><div className="panel-title mb-1">Commits that name this folder</div><ul className="space-y-1 text-[12.5px]">{data.commits.map((c) => <li key={c.hash} className="flex gap-2"><a className="mono text-accent underline" href={`#/git?commit=${c.hash}`}>{c.hash.slice(0, 8)}</a><span className="truncate">{c.subject}</span><Badge className="mono ml-auto">{c.method}</Badge></li>)}</ul></div>}
      {data.events.length > 0 && <div><div className="panel-title mb-1">Related events</div><div className="rounded-lg border hairline divide-y divide-[var(--border)]">{data.events.map((e) => <EventLine key={e.id} ev={e} compact onOpen={(x) => setParam('event', x)} />)}</div></div>}
      <div className="space-y-2">
        <div className="panel-title">Caption & tags (app-only)</div>
        <Field label="Caption">{(fid) => <input id={fid} className={inputCls} value={caption} onChange={(e) => setCaption(e.target.value)} />}</Field>
        <Field label="Tags (comma separated)">{(fid) => <input id={fid} className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />}</Field>
        <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} onClick={async () => { await api.patch(`/api/artifacts/${a.id}`, { caption, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) }); toast({ tone: 'ok', text: 'Saved. The original file is untouched.' }); reload(); }}>Save</Button>
      </div>
    </div>
  );
}
