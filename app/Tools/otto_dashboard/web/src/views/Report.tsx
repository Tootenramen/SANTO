import { useState } from 'react';
import { Printer, ArrowLeft, CheckCircle2, XCircle } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { Button, ErrorState, Skeleton, Segmented } from '../components/ui';
import { fmtDateTime, fmtDate, short } from '../lib/format';

interface Morning {
  generatedAt: string; window: { from: string; to: string; hours: number }; author: string;
  green: { stamp: string; verdict: string | null; passed: number | null; failed: number | null; commit: string | null; checks: { checks: Array<{ ok: boolean; text: string }> } | null } | null;
  done: Array<{ kind: string; title: string; proof: string | null; ref: string; at: string }>;
  notDone: Array<{ id: string; title: string; summary: string | null; occurredAt: string }>;
  decisions: Array<{ n: number; id: string; question: string; recommendation: string | null; options: string[]; origin: string; ref: { file?: string; line?: number; stamp?: string } | null }>;
  next: { steps: Array<{ key: string; section: string; title: string; next: string | null; basis: string; line: number }>; skipped: Array<{ title: string; why: string }> };
  tree: { branch: string | null; oid: string | null; count: number; entries: Array<{ path: string; xy: string }> } | null;
  locks: Array<{ key: string; path: string | null; name: string | null; holder: string | null; ageMin: number | null; stale: boolean }>;
}

/** The morning report, in the shape of the project's own REPORT.md. Printable (Ctrl+P); generated, never AI-written. */
export default function Report() {
  const [hours, setHours] = useState('24');
  const { data, error, loading } = useApi<Morning>(`/api/report/morning?hours=${hours}`);
  return (
    <div className="print-root min-h-full bg-bg">
      <div className="no-print sticky top-0 z-10 glass border-b hairline flex items-center gap-2 px-4 h-12">
        <Button size="sm" variant="ghost" icon={<ArrowLeft className="size-3.5" />} onClick={() => { window.location.hash = '#/overview'; }}>Back</Button>
        <span className="text-[13px] font-medium flex-1">Morning report</span>
        <Segmented label="Window" value={hours} onChange={setHours} options={[{ value: '12', label: '12 h' }, { value: '24', label: '24 h' }, { value: '72', label: '3 days' }]} />
        <Button size="sm" variant="primary" icon={<Printer className="size-3.5" />} onClick={() => window.print()}>Print</Button>
      </div>
      <article className="max-w-[820px] mx-auto px-6 py-8 text-[14px] leading-relaxed">
        {error && <ErrorState error={error} />}
        {loading || !data ? <Skeleton lines={14} /> : (
          <>
            <h1 className="text-[26px] font-semibold tracking-tight">Morning report — {fmtDate(data.generatedAt)}</h1>
            <p className="text-[12.5px] text-muted mt-1">{data.author} Window: {fmtDateTime(data.window.from, { date: true })} → {fmtDateTime(data.window.to, { date: true })}.</p>

            <h2 className="text-[18px] font-semibold mt-8 mb-2 border-t hairline pt-4">Is the game green?</h2>
            {!data.green ? <p>No nightly on record.</p> : (
              <>
                <p><strong>Nightly {data.green.stamp}: {data.green.verdict ?? 'NO VERDICT'} — {data.green.passed} passed, {data.green.failed} failed.</strong> Tree at <span className="mono">{short(data.green.commit)}</span>.</p>
                <ul className="mt-2 space-y-0.5">{data.green.checks?.checks.map((c, i) => <li key={i} className="flex gap-2 text-[13px]">{c.ok ? <CheckCircle2 className="size-4 text-ok shrink-0 mt-0.5" aria-label="pass" /> : <XCircle className="size-4 text-err shrink-0 mt-0.5" aria-label="fail" />}{c.text}</li>)}</ul>
              </>
            )}

            <h2 className="text-[18px] font-semibold mt-8 mb-2 border-t hairline pt-4">Done, with proof</h2>
            {!data.done.length ? <p className="text-muted">No commits or backlog ticks in this window.</p> : (
              <ol className="list-decimal pl-6 space-y-2">{data.done.map((d, i) => <li key={i}><strong>{d.title}</strong> <span className="text-muted text-[12.5px]">({d.kind === 'commit' ? `commit ${short(d.ref)}` : 'BACKLOG tick'}, {fmtDateTime(d.at, { date: true })})</span>{d.proof ? <div className="text-[13px] text-muted">Proof: {d.proof}</div> : <div className="text-[13px] text-warn">No proof line recorded.</div>}</li>)}</ol>
            )}

            <h2 className="text-[18px] font-semibold mt-8 mb-2 border-t hairline pt-4">Not done, and why</h2>
            {!data.notDone.length ? <p className="text-muted">No failed nightlies, crashes, failed builds or failed harness runs in this window.</p> : <ul className="list-disc pl-6 space-y-1">{data.notDone.map((f) => <li key={f.id}>{f.title}{f.summary ? <span className="text-muted"> — {f.summary}</span> : null}</li>)}</ul>}

            <h2 className="text-[18px] font-semibold mt-8 mb-2 border-t hairline pt-4">Decisions — one word each (recommendation first)</h2>
            {!data.decisions.length ? <p className="text-muted">Nothing is waiting on you.</p> : (
              <ol className="list-decimal pl-6 space-y-1.5">{data.decisions.map((d) => <li key={d.id}><strong>{d.question}</strong>{d.recommendation ? <> — <strong>{d.recommendation}</strong>{d.options.filter((o) => o !== d.recommendation).length ? ` / ${d.options.filter((o) => o !== d.recommendation).join(' / ')}` : ''}</> : <span className="text-muted"> — no recommendation stated</span>} <span className="text-[12px] text-subtle">({d.origin === 'backlog_cd' ? `BACKLOG.md:${d.ref?.line}` : `REPORT ${d.ref?.stamp}`})</span></li>)}</ol>
            )}

            <h2 className="text-[18px] font-semibold mt-8 mb-2 border-t hairline pt-4">State of the tree</h2>
            <p>{data.tree ? (data.tree.count ? <>Working tree on <span className="mono">{data.tree.branch}</span> has <strong>{data.tree.count} uncommitted change(s)</strong> (rule 5).</> : <>Clean on <span className="mono">{data.tree.branch}</span> at <span className="mono">{short(data.tree.oid)}</span>.</>) : 'Git not read.'} {data.locks.length ? `${data.locks.length} lock(s)/checkout(s) held${data.locks.some((l) => l.stale) ? `, ${data.locks.filter((l) => l.stale).length} stale` : ''}.` : 'No locks held.'}</p>

            <h2 className="text-[18px] font-semibold mt-8 mb-2 border-t hairline pt-4">Next</h2>
            {data.next.steps.map((s, i) => <p key={s.key} className={i ? 'text-[13px] text-muted' : ''}>{i + 1}. <strong>{s.title}</strong> ({s.section}, BACKLOG.md:{s.line}){s.next ? ` — ${s.next}` : ''}</p>)}
            <p className="text-[12px] text-subtle mt-8 border-t hairline pt-3">Generated by Mission Control from evidence at {fmtDateTime(data.generatedAt, { date: true, seconds: true })}. Every line above links to a file, commit or report in the app.</p>
          </>
        )}
      </article>
    </div>
  );
}
