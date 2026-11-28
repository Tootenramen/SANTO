import { useState, type ReactNode } from 'react';
import { GitCommit, FileText, Lock, AppWindow, Bot, Brain, HardDrive, ScrollText, Gavel, BookOpen, Zap, Cpu, FolderOpen, ExternalLink, Link2, ChevronDown, ChevronRight, Hash } from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Badge, Button, ErrorState, ProvBadge, SevBadge, Skeleton, Time, cx, Tip } from './ui';
import { fmtDateTime, utcTitle } from '../lib/format';

export interface ApiEvent {
  id: string; source: string; sourceEventId: string; type: string; schemaVersion: number; occurredAt: string; ingestedAt: string; actor: string | null; title: string; summary: string | null;
  severity: string; status: string | null; provenance: string; confidence: number; sensitivity: string; redactions: number; workstream: string | null; payload: any; ref: { file?: string; line?: number; commit?: string; folder?: string; note?: string } | null; contentHash: string | null; updated?: boolean;
}

export function sourceIcon(source: string, type = ''): ReactNode {
  const c = 'size-3.5';
  if (source === 'git' || type.startsWith('git.')) return <GitCommit className={c} aria-hidden />;
  if (source === 'files') return <FileText className={c} aria-hidden />;
  if (source === 'locks') return <Lock className={c} aria-hidden />;
  if (source.startsWith('app')) return <AppWindow className={c} aria-hidden />;
  if (source === 'claude-memory') return <Brain className={c} aria-hidden />;
  if (source.startsWith('claude')) return <Bot className={c} aria-hidden />;
  if (source === 'evidence') return type.startsWith('nightly') ? <Zap className={c} aria-hidden /> : <FolderOpen className={c} aria-hidden />;
  if (source === 'backlog') return <ScrollText className={c} aria-hidden />;
  if (source === 'docs') return <BookOpen className={c} aria-hidden />;
  if (source === 'system') return <HardDrive className={c} aria-hidden />;
  if (source === 'app') return type.startsWith('decision') ? <Gavel className={c} aria-hidden /> : <BookOpen className={c} aria-hidden />;
  return <Cpu className={c} aria-hidden />;
}

const SEV_BAR: Record<string, string> = { critical: 'bg-crit', error: 'bg-err', warning: 'bg-warn', notice: 'bg-notice', info: 'bg-transparent', debug: 'bg-transparent' };

export function EventLine({ ev, onOpen, unread, compact, selected }: { ev: ApiEvent; onOpen: (id: string) => void; unread?: boolean; compact?: boolean; selected?: boolean }) {
  return (
    <button type="button" onClick={() => onOpen(ev.id)} aria-label={`${ev.severity} ${ev.type}: ${ev.title}`}
      className={cx('mc-row group relative w-full text-left flex items-start gap-3 px-4 cursor-pointer hover:bg-hover focus-visible:bg-hover', compact ? 'py-1.5' : 'py-2.5', selected && 'bg-accent-soft')}>
      <span className={cx('absolute left-0 top-2 bottom-2 w-[2px]', SEV_BAR[ev.severity] ?? 'bg-transparent')} aria-hidden />
      <Time iso={ev.occurredAt} className="mono text-[11px] text-subtle w-[92px] shrink-0 pt-0.5" />
      <span className="text-subtle pt-0.5 shrink-0">{sourceIcon(ev.source, ev.type)}</span>
      <span className="mc-row-body min-w-0 flex-1">
        <span className="flex items-center gap-2 min-w-0">
          {unread && <span className="size-1.5 rounded-full bg-accent shrink-0" aria-label="unread" />}
          <span className={cx('truncate text-[13px]', ev.severity === 'critical' || ev.severity === 'error' ? 'text-fg font-medium' : 'text-fg')}>{ev.title}</span>
        </span>
        {!compact && ev.summary && <span className="block truncate text-[12px] text-muted mt-0.5">{ev.summary}</span>}
      </span>
      <span className="hidden md:flex items-center gap-1.5 shrink-0">
        {ev.actor && <span className="text-[11.5px] text-subtle max-w-[120px] truncate">{ev.actor}</span>}
        {(ev.severity === 'warning' || ev.severity === 'error' || ev.severity === 'critical') && <SevBadge severity={ev.severity} />}
        {ev.provenance !== 'OBSERVED' && <ProvBadge p={ev.provenance} confidence={ev.confidence} />}
        <Badge tone="neutral" className="mono">{ev.type}</Badge>
      </span>
    </button>
  );
}

interface Detail { event: ApiEvent; links: Array<{ from_kind: string; from_id: string; to_kind: string; to_id: string; method: string; detail: string | null; confidence: number }>; excerptAvailable: boolean }

export function EventInspector({ id }: { id: string }) {
  const { data, error, loading, reload } = useApi<Detail>(`/api/events/${encodeURIComponent(id)}`);
  const [excerpt, setExcerpt] = useState<{ lines: Array<{ n: number; text: string }>; file: string; line: number; mtime: string } | null>(null);
  const [exErr, setExErr] = useState<string | null>(null);
  const [showPayload, setShowPayload] = useState(false);
  if (loading) return <div className="p-4"><Skeleton lines={8} /></div>;
  if (error) return <div className="p-4"><ErrorState error={error} retry={reload} /></div>;
  if (!data) return null;
  const e = data.event;
  const latency = Date.parse(e.ingestedAt) - Date.parse(e.occurredAt);
  const loadExcerpt = async () => {
    setExErr(null);
    try { setExcerpt(await api.get(`/api/evidence/excerpt?file=${encodeURIComponent(e.ref!.file!)}&line=${e.ref!.line ?? 1}`)); } catch (x) { setExErr((x as Error).message); }
  };
  const Row = ({ k, children }: { k: string; children: ReactNode }) => (
    <div className="grid grid-cols-[120px_1fr] gap-3 py-1.5 border-b hairline text-[12.5px]"><dt className="text-subtle">{k}</dt><dd className="min-w-0 break-words">{children}</dd></div>
  );
  return (
    <div className="p-4 space-y-4 mc-fade-up">
      <div>
        <div className="flex flex-wrap items-center gap-1.5 mb-2"><SevBadge severity={e.severity} /><ProvBadge p={e.provenance} confidence={e.confidence} /><Badge className="mono">{e.type} v{e.schemaVersion}</Badge>{e.sensitivity === 'sensitive' && <Badge tone="amber">sensitive</Badge>}{e.redactions > 0 && <Badge tone="warn">{e.redactions} redacted</Badge>}</div>
        <h3 className="text-[15px] font-semibold leading-snug">{e.title}</h3>
        {e.summary && <p className="text-[13px] text-muted mt-1 whitespace-pre-wrap">{e.summary}</p>}
      </div>
      <dl>
        <Row k="Occurred"><span title={utcTitle(e.occurredAt)}>{fmtDateTime(e.occurredAt, { seconds: true, date: true })}</span> <span className="text-subtle mono text-[11px]">({e.occurredAt})</span></Row>
        <Row k="Ingested"><span title={utcTitle(e.ingestedAt)}>{fmtDateTime(e.ingestedAt, { seconds: true, date: true })}</span>{latency >= 0 && latency < 3600_000 && <span className="text-subtle"> · {latency} ms after it occurred</span>}{latency >= 3600_000 && <span className="text-subtle"> · backfilled</span>}</Row>
        <Row k="Source">{e.source} <span className="text-subtle mono text-[11px]">#{e.sourceEventId.slice(0, 80)}</span></Row>
        {e.actor && <Row k="Actor">{e.actor}</Row>}
        {e.workstream && <Row k="Workstream">{e.workstream}</Row>}
        {e.status && <Row k="State">{e.status}</Row>}
        {e.contentHash && <Row k="sha256"><span className="mono text-[11px]">{e.contentHash}</span></Row>}
        {e.ref && (
          <Row k="Evidence">
            <div className="space-y-1">
              {e.ref.file && <div className="mono text-[11.5px] break-all">{e.ref.file}{e.ref.line ? `:${e.ref.line}` : ''}</div>}
              {e.ref.folder && <div className="mono text-[11.5px] break-all">{e.ref.folder}</div>}
              {e.ref.commit && <a className="text-accent underline mono text-[11.5px]" href={`#/git?commit=${e.ref.commit}`}>commit {e.ref.commit.slice(0, 10)}</a>}
              {e.ref.note && <div className="text-subtle text-[11.5px]">{e.ref.note}</div>}
              {e.ref.file && (data.excerptAvailable
                ? <Button size="sm" variant="subtle" onClick={loadExcerpt} icon={<ExternalLink className="size-3.5" />}>Show the source lines</Button>
                : <div className="text-[11.5px] text-subtle">Excerpt not available for this file type (transcripts, binaries, archives and secrets are never excerpted).</div>)}
            </div>
          </Row>
        )}
      </dl>
      {exErr && <div role="alert" className="text-[12.5px] text-err">{exErr}</div>}
      {excerpt && (
        <div className="rounded-lg border hairline bg-bg-elev overflow-auto scroll-thin max-h-80" tabIndex={0} aria-label="Source excerpt">
          <div className="px-3 py-1.5 text-[11px] text-subtle border-b hairline">{excerpt.file} · file modified {fmtDateTime(excerpt.mtime, { date: true })}</div>
          <div className="min-w-max py-1">{excerpt.lines.map((l) => (
            <div key={l.n} className={cx('diff-line flex gap-3', l.n === excerpt.line && 'bg-accent-soft')}><span className="text-subtle w-10 text-right select-none">{l.n}</span><span>{l.text}</span></div>
          ))}</div>
        </div>
      )}
      {data.links.length > 0 && (
        <div>
          <div className="panel-title mb-2 flex items-center gap-1.5"><Link2 className="size-3.5" aria-hidden />Links and how they were made</div>
          <ul className="space-y-1">
            {data.links.map((l, i) => {
              const other = l.from_id === e.id || (e.ref?.commit && l.from_id === e.ref.commit) ? { kind: l.to_kind, id: l.to_id } : { kind: l.from_kind, id: l.from_id };
              return (
                <li key={i} className="flex items-center gap-2 text-[12.5px]">
                  <Badge className="mono">{l.method}</Badge>
                  <a href={linkHref(other.kind, other.id)} className="text-accent underline truncate">{other.kind}: {other.id.slice(0, 60)}</a>
                  {l.detail && <Tip label={l.detail}><span className="text-subtle truncate">{l.detail}</span></Tip>}
                </li>
              );
            })}
          </ul>
          <p className="text-[11.5px] text-subtle mt-2">A link records correlation and its method. It is not a claim of cause.</p>
        </div>
      )}
      {e.payload && (
        <div>
          <button type="button" onClick={() => setShowPayload(!showPayload)} className="panel-title flex items-center gap-1 cursor-pointer" aria-expanded={showPayload}>{showPayload ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}<Hash className="size-3.5" aria-hidden />Payload</button>
          {showPayload && <pre className="mt-2 rounded-lg border hairline bg-bg-elev p-3 text-[11.5px] mono overflow-auto scroll-thin max-h-80">{JSON.stringify(e.payload, null, 2)}</pre>}
        </div>
      )}
    </div>
  );
}

export function linkHref(kind: string, id: string): string {
  const e = encodeURIComponent(id);
  switch (kind) {
    case 'commit': return `#/git?commit=${e}`;
    case 'backlog': return `#/board?item=${e}`;
    case 'nightly': return `#/verification?nightly=${e}`;
    case 'session': return `#/agents?session=${e}`;
    case 'event': return `#/activity?event=${e}`;
    case 'evidence_folder': return `#/artifacts?folder=${e}`;
    case 'journal': return `#/journal?id=${e}`;
    case 'decision': return `#/decisions?id=${e}`;
    case 'file': return `#/git?file=${e}`;
    default: return `#/search?q=${e}`;
  }
}
