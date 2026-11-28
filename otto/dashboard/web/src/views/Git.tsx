import { useMemo, useState } from 'react';
import { GitBranch, GitCommit, FileDiff, HardDrive, Image as ImageIcon, FolderGit2, AlertTriangle, CheckCircle2, Link2, Lock, SplitSquareHorizontal } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useRoute, setParam } from '../lib/hooks';
import { Badge, Button, DiffView, EmptyState, ErrorState, PageHeader, Panel, Segmented, Skeleton, Time, Verdict, cx, Tip } from '../components/ui';
import { fmtBytes, fmtNum, short } from '../lib/format';

interface Commit { hash: string; parents: string[]; author_name: string; committed_at: string; subject: string; proof_line: string | null; files_changed: number; insertions: number; deletions: number; binary_files: number; lfs_files: number; refs: string | null; is_merge: number; nightlies: Array<{ id: string; verdict: string | null }>; backlogLinks: number }
interface Summary { branches: Array<{ name: string; oid: string; upstream: string | null; current: boolean; date: string | null }>; worktrees: Array<{ path: string; head: string | null; branch: string | null; detached: boolean; locked: boolean }>; remotes: string[]; lfs: string | null; tree: { branch: string | null; oid: string | null; entries: Array<{ path: string; xy: string; kind: string; staged: boolean; unstaged: boolean; lfs: boolean; oldPath?: string }>; at: string; count: number } | null; commits: number }

export default function GitView() {
  const route = useRoute();
  const tab = route.params.get('tab') ?? (route.params.get('file') ? 'file' : 'history');
  const summary = useApi<Summary>('/api/git/summary', { refreshOn: ['git'] });
  const commit = route.params.get('commit');
  return (
    <div>
      <PageHeader title="Git & Changes" subtitle={summary.data ? <>{fmtNum(summary.data.commits)} commits · {summary.data.branches.length} branch(es) · {summary.data.worktrees.length} worktree(s) · {summary.data.remotes.length ? `remotes: ${summary.data.remotes.join(', ')}` : 'no remotes (DIRECTOR decision: not yet)'} · {summary.data.lfs ?? 'git-lfs not found'}</> : 'Loading…'}
        actions={<Segmented label="Git section" value={tab} onChange={(v) => setParam('tab', v)} options={[{ value: 'history', label: 'History' }, { value: 'tree', label: `Working tree${summary.data?.tree?.count ? ` (${summary.data.tree.count})` : ''}` }, { value: 'refs', label: 'Branches & worktrees' }, { value: 'file', label: 'File history' }]} />} />
      {summary.error && <ErrorState error={summary.error} retry={summary.reload} />}
      {tab === 'history' && <History selected={commit} />}
      {tab === 'tree' && <Tree summary={summary.data} />}
      {tab === 'refs' && summary.data && <Refs s={summary.data} />}
      {tab === 'file' && <FileHistory path={route.params.get('file') ?? ''} />}
    </div>
  );
}

// Lane layout for the commit graph: first-parent chains get stable columns.
function layout(commits: Commit[]) {
  const lanes: Array<string | null> = [];
  const rows = commits.map((c) => {
    let col = lanes.indexOf(c.hash);
    if (col === -1) { col = lanes.indexOf(null); if (col === -1) { col = lanes.length; lanes.push(null); } }
    const before = [...lanes];
    lanes[col] = c.parents[0] ?? null;
    const merges: number[] = [];
    for (const p of c.parents.slice(1)) { let pc = lanes.indexOf(p); if (pc === -1) { pc = lanes.indexOf(null); if (pc === -1) { pc = lanes.length; lanes.push(p); } else lanes[pc] = p; } merges.push(pc); }
    for (let i = 0; i < lanes.length; i++) if (i !== col && lanes[i] === c.hash) lanes[i] = null;
    return { c, col, before, after: [...lanes], merges };
  });
  return { rows, width: Math.max(1, ...rows.map((r) => Math.max(r.before.length, r.after.length))) };
}

const LANE_COLORS = ['var(--accent)', 'var(--amber)', 'var(--magenta)', 'var(--ok)', 'var(--notice)', 'var(--info)'];

function History({ selected }: { selected: string | null }) {
  const { data, error, loading } = useApi<{ commits: Commit[] }>('/api/git/commits?limit=500', { refreshOn: ['git'] });
  const g = useMemo(() => layout(data?.commits ?? []), [data]);
  if (error) return <ErrorState error={error} />;
  if (loading || !data) return <Skeleton lines={12} />;
  const ROW = 44;
  const LW = 14;
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <Panel title={<span className="flex items-center gap-1.5"><GitCommit className="size-3.5" aria-hidden />Commit graph</span>} bodyClass="p-0">
        <ol className="relative max-h-[calc(100vh-14rem)] overflow-y-auto scroll-thin" aria-label="Commits, newest first">
          {g.rows.map((r, i) => (
            <li key={r.c.hash}>
              <button type="button" onClick={() => setParam('commit', r.c.hash)} aria-current={selected === r.c.hash} className={cx('w-full flex items-stretch text-left hover:bg-hover transition-base cursor-pointer', selected === r.c.hash && 'bg-accent-soft')} style={{ height: ROW }}>
                <svg width={g.width * LW + 10} height={ROW} className="shrink-0" aria-hidden>
                  {r.before.map((h, lane) => h && <line key={`b${lane}`} x1={lane * LW + 10} y1={0} x2={lane * LW + 10} y2={ROW / 2} stroke={LANE_COLORS[lane % 6]} strokeWidth={2} opacity={0.7} />)}
                  {r.after.map((h, lane) => h && <line key={`a${lane}`} x1={lane * LW + 10} y1={ROW / 2} x2={lane * LW + 10} y2={ROW} stroke={LANE_COLORS[lane % 6]} strokeWidth={2} opacity={0.7} />)}
                  {r.merges.map((m) => <path key={`m${m}`} d={`M${r.col * LW + 10} ${ROW / 2} C ${r.col * LW + 10} ${ROW}, ${m * LW + 10} ${ROW / 2}, ${m * LW + 10} ${ROW}`} stroke={LANE_COLORS[m % 6]} strokeWidth={2} fill="none" opacity={0.7} />)}
                  <circle cx={r.col * LW + 10} cy={ROW / 2} r={r.c.is_merge ? 5 : 4} fill={i === 0 ? LANE_COLORS[r.col % 6] : 'var(--surface)'} stroke={LANE_COLORS[r.col % 6]} strokeWidth={2} />
                </svg>
                <span className="min-w-0 flex-1 py-1.5 pr-3">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="truncate text-[13px]">{r.c.subject}</span>
                    {r.c.refs && <Badge tone="accent" className="shrink-0">{r.c.refs.replace('HEAD -> ', '')}</Badge>}
                  </span>
                  <span className="flex items-center gap-2 text-[11.5px] text-subtle">
                    <span className="mono">{short(r.c.hash)}</span><span>{r.c.author_name}</span><Time iso={r.c.committed_at} />
                    <span className="text-ok">+{fmtNum(r.c.insertions)}</span><span className="text-err">−{fmtNum(r.c.deletions)}</span>
                    {r.c.lfs_files > 0 && <span title="LFS files">{r.c.lfs_files} LFS</span>}
                    {r.c.proof_line && <CheckCircle2 className="size-3 text-ok" aria-label="has a proof line" />}
                    {r.c.nightlies.map((n) => <Verdict key={n.id} v={n.verdict} />)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </Panel>
      <div>{selected ? <CommitDetail hash={selected} /> : <Panel><EmptyState icon={<GitCommit className="size-6" />} title="Select a commit" detail="See its proof line, files (LFS shown as binaries with size and oid), text diffs, the backlog items and nightlies it links to, and the real captured stills tied to it by evidence." /></Panel>}</div>
    </div>
  );
}

interface Detail { commit: Record<string, any>; files: Array<{ path: string; additions: number | null; deletions: number | null; is_binary: number; is_lfs: number }>; backlog: Array<{ method: string; detail: string | null; item: { key: string; title: string; section_key: string; checked: number; proof: string | null } | null }>; nightlies: Array<{ id: string; stamp: string; verdict: string | null; passed: number; failed: number }>; evidenceFolders: string[]; visuals: Array<{ id: string; path: string; width: number | null; height: number | null; suspect: number; suspect_reason: string | null; captured_at: string; folder: string; tie: string }>; pairs: Array<{ before: string; after: string; slot: string; beforeNightly: string; afterNightly: string; method: string }> }

function CommitDetail({ hash }: { hash: string }) {
  const { data, error, loading } = useApi<Detail>(`/api/git/commits/${hash}`);
  const [diff, setDiff] = useState<{ path: string; res: { kind: string; text?: string; note: string; pointer?: { oid: string; size: number } | null } } | null>(null);
  const openDiff = async (path: string) => setDiff({ path, res: await api.get(`/api/git/commits/${hash}/diff?path=${encodeURIComponent(path)}`) });
  if (error) return <ErrorState error={error} />;
  if (loading || !data) return <Panel><Skeleton lines={10} /></Panel>;
  const c = data.commit;
  return (
    <div className="space-y-4">
      <Panel title={<span className="mono">{c.hash}</span>} subtitle={<>{c.author_name} · <Time iso={c.committed_at} /> · parents {String(c.parents || '').split(' ').filter(Boolean).map((p: string) => p.slice(0, 8)).join(', ') || 'none'}</>}>
        <h3 className="text-[15px] font-semibold leading-snug">{c.subject}</h3>
        {c.proof_line ? <div className="mt-2 border-l-2 border-ok bg-ok-soft px-3 py-2 text-[12.5px]"><span className="font-medium text-ok">Proof line:</span> {c.proof_line}</div> : <div className="mt-2 text-[12px] text-warn flex items-center gap-1.5"><AlertTriangle className="size-3.5" aria-hidden />No proof line in the message (rule 5 asks for one).</div>}
        {c.body && <pre className="mt-3 whitespace-pre-wrap text-[12.5px] text-muted mono max-h-64 overflow-auto scroll-thin">{c.body}</pre>}
        <div className="flex flex-wrap gap-1.5 mt-3">
          <Badge>{c.files_changed} files</Badge><Badge tone="ok">+{fmtNum(c.insertions)}</Badge><Badge tone="err">−{fmtNum(c.deletions)}</Badge>{c.binary_files > 0 && <Badge tone="notice">{c.binary_files} binary</Badge>}{c.lfs_files > 0 && <Badge tone="info">{c.lfs_files} LFS</Badge>}
        </div>
      </Panel>

      {(data.backlog.length > 0 || data.nightlies.length > 0 || data.evidenceFolders.length > 0) && (
        <Panel title={<span className="flex items-center gap-1.5"><Link2 className="size-3.5" aria-hidden />Linked evidence</span>}>
          <ul className="space-y-1.5 text-[12.5px]">
            {data.backlog.map((b, i) => b.item && <li key={i} className="flex gap-2 items-center"><Badge className="mono">{b.method}</Badge><a className="text-accent underline truncate" href={`#/board?item=${encodeURIComponent(b.item.key)}`}>{b.item.section_key} · {b.item.title}</a>{b.detail && <span className="text-subtle truncate">{b.detail}</span>}</li>)}
            {data.nightlies.map((n) => <li key={n.id} className="flex gap-2 items-center"><Badge className="mono">hash_in_report</Badge><Verdict v={n.verdict} passed={n.passed} failed={n.failed} /><a className="text-accent underline" href={`#/verification?nightly=${n.id}`}>nightly {n.stamp}</a><span className="text-subtle">ran with the tree at this commit</span></li>)}
            {data.evidenceFolders.map((f) => <li key={f} className="flex gap-2 items-center"><Badge className="mono">path_in_message</Badge><a className="text-accent underline" href={`#/artifacts?folder=${encodeURIComponent(f)}`}>{f}</a></li>)}
          </ul>
        </Panel>
      )}

      <Panel title={<span className="flex items-center gap-1.5"><ImageIcon className="size-3.5" aria-hidden />Captured visuals</span>} subtitle="Only real stills tied to this commit by evidence; never generated">
        {data.visuals.length === 0 ? <div className="text-[12.5px] text-subtle">No captures are tied to this commit. (Visuals appear when a nightly ran at this tree, or the message names an evidence folder with stills.)</div> : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {data.visuals.slice(0, 24).map((v) => (
              <a key={v.id} href={`#/artifacts?id=${v.id}`} className="group block rounded-lg border hairline overflow-hidden bg-bg-elev">
                <img src={`/api/artifacts/${v.id}/thumb`} alt={`${v.path.split(/[\\/]/).pop()} (${v.width}×${v.height})`} loading="lazy" className="w-full aspect-video object-contain bg-black" />
                <div className="px-2 py-1 text-[11px]"><div className="truncate">{v.path.split(/[\\/]/).pop()}</div><div className="text-subtle">{v.width}×{v.height}{v.suspect ? <span className="text-warn"> · SUSPECT</span> : ''}</div></div>
              </a>
            ))}
          </div>
        )}
        {data.pairs.length > 0 && <PairSlider pair={data.pairs[0]} count={data.pairs.length} />}
      </Panel>

      <Panel title={<span className="flex items-center gap-1.5"><FileDiff className="size-3.5" aria-hidden />Files</span>} bodyClass="p-0">
        <ul className="max-h-[420px] overflow-y-auto scroll-thin divide-y divide-[var(--border)]">
          {data.files.map((f) => (
            <li key={f.path}>
              <button type="button" onClick={() => openDiff(f.path)} className={cx('w-full flex items-center gap-2 px-4 py-1.5 text-left hover:bg-hover cursor-pointer text-[12.5px]', diff?.path === f.path && 'bg-accent-soft')}>
                <span className="mono truncate flex-1">{f.path}</span>
                {f.is_lfs ? <Badge tone="info" icon={<HardDrive className="size-3" />}>LFS binary</Badge> : f.is_binary ? <Badge tone="notice">binary</Badge> : <><span className="text-ok tnum">+{f.additions}</span><span className="text-err tnum">−{f.deletions}</span></>}
              </button>
            </li>
          ))}
        </ul>
      </Panel>
      {diff && (
        <Panel title={<span className="mono">{diff.path}</span>} actions={<Button size="sm" variant="ghost" onClick={() => setDiff(null)}>Close</Button>}>
          {diff.res.kind === 'lfs' ? (
            <div className="text-[13px] space-y-1"><div className="flex items-center gap-2"><HardDrive className="size-4 text-info" aria-hidden />Git LFS object — binary content is never rendered as a text diff.</div>{diff.res.pointer && <div className="mono text-[12px] text-muted">oid sha256:{diff.res.pointer.oid} · {fmtBytes(diff.res.pointer.size)}</div>}<div className="text-[12px] text-subtle">Binary assets cannot be diffed or merged as text. See file history for size and commits; stills are in Artifacts.</div></div>
          ) : diff.res.kind === 'binary' ? <div className="text-[13px] text-muted">{diff.res.note}</div> : <>{diff.res.note && <div className="text-[12px] text-warn mb-2">{diff.res.note}</div>}<DiffView text={diff.res.text ?? ''} /></>}
        </Panel>
      )}
    </div>
  );
}

function PairSlider({ pair, count }: { pair: Detail['pairs'][number]; count: number }) {
  const [pos, setPos] = useState(50);
  return (
    <div className="mt-4">
      <div className="flex items-center gap-2 text-[12px] mb-1.5"><SplitSquareHorizontal className="size-3.5" aria-hidden /><span className="font-medium">Before / after: {pair.slot}</span><span className="text-subtle">{pair.beforeNightly} → {pair.afterNightly}{count > 1 ? ` (+${count - 1} more pairs)` : ''}</span></div>
      <div className="relative rounded-lg overflow-hidden border hairline bg-black select-none aspect-video">
        <img src={`/api/artifacts/${pair.after}/file`} alt={`After: ${pair.slot} in nightly ${pair.afterNightly}`} className="absolute inset-0 w-full h-full object-contain" />
        <div className="absolute inset-0 overflow-hidden" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}><img src={`/api/artifacts/${pair.before}/file`} alt={`Before: ${pair.slot} in nightly ${pair.beforeNightly}`} className="absolute inset-0 w-full h-full object-contain" /></div>
        <div className="absolute top-0 bottom-0 w-0.5 bg-white/80" style={{ left: `${pos}%` }} aria-hidden />
      </div>
      <input type="range" min={0} max={100} value={pos} onChange={(e) => setPos(+e.target.value)} aria-label="Before/after position" className="w-full mt-2" />
      <p className="text-[11px] text-subtle">Pairing method: {pair.method}.</p>
    </div>
  );
}

function Tree({ summary }: { summary: Summary | null }) {
  const { data } = useApi<{ tree: Summary['tree']; claims: Array<{ path: string | null; holder: string | null; ageMin: number | null }> }>('/api/git/tree', { refreshOn: ['git', 'lock'] });
  const [diff, setDiff] = useState<{ path: string; kind: string; text?: string; note: string } | null>(null);
  const tree = data?.tree ?? summary?.tree;
  if (!tree) return <Skeleton />;
  const claimFor = (p: string) => data?.claims.find((c) => c.path && (p === c.path || p.startsWith(c.path + '/')));
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title={`Working tree on ${tree.branch} at ${short(tree.oid)}`} subtitle={<>Observed <Time iso={tree.at} rel /> via git status --no-optional-locks (never takes index.lock)</>} bodyClass="p-0">
        {tree.entries.length === 0 ? <EmptyState icon={<CheckCircle2 className="size-6 text-ok" />} title="Clean" detail="Nothing uncommitted. Rule 5 satisfied." /> : (
          <>
            <div className="px-4 py-2 text-[12.5px] bg-warn-soft text-warn border-b hairline flex items-center gap-2"><AlertTriangle className="size-3.5" aria-hidden />{tree.entries.length} uncommitted change(s). 00_RULES rule 5: never sleep on a dirty tree.</div>
            <ul className="divide-y divide-[var(--border)]">
              {tree.entries.map((e) => {
                const cl = claimFor(e.path);
                return (
                  <li key={e.path}>
                    <button type="button" onClick={async () => setDiff({ path: e.path, ...(await api.get<{ kind: string; text?: string; note: string }>(`/api/git/tree/diff?path=${encodeURIComponent(e.path)}`)) })} className="w-full flex items-center gap-2 px-4 py-1.5 text-left hover:bg-hover cursor-pointer text-[12.5px]">
                      <Badge className="mono w-8 justify-center">{e.xy}</Badge>
                      <span className="mono truncate flex-1">{e.path}</span>
                      <Badge tone={e.kind === 'untracked' ? 'notice' : e.kind === 'deleted' ? 'err' : 'warn'}>{e.kind}</Badge>
                      {e.staged && <Badge tone="ok">staged</Badge>}
                      {e.lfs && <Badge tone="info">LFS</Badge>}
                      {cl && <Tip label={`Checked out by ${cl.holder} for ${cl.ageMin} min`}><span><Badge tone="accent" icon={<Lock className="size-3" />}>{cl.holder}</Badge></span></Tip>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Panel>
      {diff && <Panel title={<span className="mono">{diff.path}</span>} actions={<Button size="sm" variant="ghost" onClick={() => setDiff(null)}>Close</Button>}>{diff.text ? <DiffView text={diff.text} /> : <div className="text-[13px] text-muted">{diff.note}</div>}</Panel>}
    </div>
  );
}

function Refs({ s }: { s: Summary }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title={<span className="flex items-center gap-1.5"><GitBranch className="size-3.5" aria-hidden />Branches</span>} bodyClass="p-0">
        <ul className="divide-y divide-[var(--border)]">{s.branches.map((b) => <li key={b.name} className="flex items-center gap-2 px-4 py-2 text-[13px]"><span className="mono">{b.name}</span>{b.current && <Badge tone="accent">current</Badge>}<span className="mono text-subtle text-[12px]">{short(b.oid)}</span><Time iso={b.date} className="ml-auto text-[12px] text-subtle" /></li>)}</ul>
      </Panel>
      <Panel title={<span className="flex items-center gap-1.5"><FolderGit2 className="size-3.5" aria-hidden />Worktrees</span>} subtitle="CODE lane: one worktree per parallel code agent (00_RULES)" bodyClass="p-0">
        <ul className="divide-y divide-[var(--border)]">{s.worktrees.map((w) => <li key={w.path} className="px-4 py-2 text-[13px]"><div className="mono break-all">{w.path}</div><div className="text-[12px] text-subtle">{w.branch ?? (w.detached ? 'detached' : '?')} · {short(w.head)}{w.locked ? ' · locked' : ''}</div></li>)}</ul>
      </Panel>
    </div>
  );
}

function FileHistory({ path }: { path: string }) {
  const [input, setInput] = useState(path);
  const { data, loading } = useApi<{ path: string; commits: Array<{ hash: string; subject: string; author_name: string; committed_at: string; additions: number | null; deletions: number | null; is_binary: number; is_lfs: number }>; state: { size: number; mtime_ms: number; sha256: string | null; kind: string; vendor: number; metadata_only: number } | null }>(path ? `/api/git/file-history?path=${encodeURIComponent(path)}` : null);
  return (
    <div className="space-y-4">
      <form onSubmit={(e) => { e.preventDefault(); setParam('file', input); }} className="flex gap-2 max-w-2xl">
        <input aria-label="Project-relative path" className="w-full h-8 rounded-md bg-bg-elev border border-line px-2.5 text-[13px] mono" value={input} onChange={(e) => setInput(e.target.value)} placeholder="BACKLOG.md or src/app/main.ts" />
        <Button type="submit" variant="primary">Show</Button>
      </form>
      {!path ? <Panel><EmptyState title="Enter a project-relative path" /></Panel> : loading ? <Skeleton /> : data && (
        <Panel title={<span className="mono">{data.path}</span>} subtitle={data.state ? <>{fmtBytes(data.state.size)} · {data.state.kind}{data.state.vendor ? ' · vendor, patch-only' : ''}{data.state.metadata_only ? ' · metadata only' : ` · sha256 ${data.state.sha256?.slice(0, 16)}…`}</> : 'Not in the watched scope'} bodyClass="p-0">
          <ul className="divide-y divide-[var(--border)]">{data.commits.map((c) => <li key={c.hash}><a href={`#/git?commit=${c.hash}`} className="flex items-center gap-2 px-4 py-2 text-[13px] hover:bg-hover"><span className="mono text-accent">{short(c.hash)}</span><span className="truncate flex-1">{c.subject}</span>{c.is_lfs ? <Badge tone="info">LFS</Badge> : c.is_binary ? <Badge>binary</Badge> : <span className="text-[12px]"><span className="text-ok">+{c.additions}</span> <span className="text-err">−{c.deletions}</span></span>}<Time iso={c.committed_at} className="text-[12px] text-subtle" /></a></li>)}</ul>
          {!data.commits.length && <div className="p-4 text-[13px] text-muted">No commits touch this path.</div>}
        </Panel>
      )}
    </div>
  );
}
