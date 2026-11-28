import { useState } from 'react';
import { AppWindow, Hammer, HardDrive, Zap, CheckCircle2, XCircle, AlertTriangle, Activity as ActivityIcon } from 'lucide-react';
import { useApi, useRoute, setParam } from '../lib/hooks';
import { Badge, Button, EmptyState, ErrorState, PageHeader, Panel, Segmented, Skeleton, Time, Verdict, cx } from '../components/ui';
import { ActionDialog, type ActionRequest } from '../components/actions';
import { ChartFrame, VerdictColumns, StepLine, DataTable } from '../components/charts';
import { fmtBytes, fmtNum, short } from '../lib/format';

interface Drive { drive: string; mounted: boolean; freeGb: number | null; totalGb: number | null; belowStopLine: boolean | null }
interface AppState { running: boolean; pids: number[]; since: string | null; memKb: number; building: number; label: string; watching: string[]; configured: boolean }
interface SystemData { drives: Drive[]; processes: { app: AppState } }
interface Nightly {
  id: string; stamp: string; occurred_at: string; verdict: string | null; passed: number; failed: number; commit_ref: string | null; folder: string; report_present: number;
  checks: { checks: Array<{ ok: boolean; text: string }>; suites: { passed: number; total: number } | null } | null;
  selftests: Array<{ test: string; checks: number | null; verdict: string; line: string }>;
}
interface HarnessRun { id: string; kind: string; stamp: string; occurred_at: string; verdict: string | null; passed: number | null; failed: number | null; title: string; checks: { checks: Array<{ ok: boolean; text: string }> } | null; folder: string }

// What the project's verification command and its harnesses reported. Every value is exactly what the report says;
// nothing here is recomputed, and nothing runs without an approved action.
export default function Verification() {
  const route = useRoute();
  const tab = route.params.get('tab') ?? 'trend';
  const sys = useApi<SystemData>('/api/system', { refreshOn: ['app', 'system'], debounceMs: 1500, intervalMs: 30_000 });
  const nightlies = useApi<{ runs: Nightly[] }>('/api/verification/nightlies', { refreshOn: ['ingest'] });
  const [action, setAction] = useState<ActionRequest | null>(null);
  if (sys.error) return <ErrorState error={sys.error} retry={sys.reload} />;
  if (sys.loading || !sys.data) return <Skeleton lines={12} />;
  const app = sys.data.processes.app;
  const runs = nightlies.data?.runs ?? [];
  const latest = runs[runs.length - 1];
  const busyReason = app.running ? `${app.label} is running (builds and harnesses need it closed)` : app.building ? 'a build is running' : null;
  const run = (h: string) => setAction({ kind: 'harness.run', params: { harness: h } });

  return (
    <div className="space-y-4">
      <PageHeader title="Verification" subtitle="What the project's verification command and harnesses reported. Every value is harness-reported or process-observed; nothing here runs without your approval."
        actions={<Segmented label="Verification section" value={tab} onChange={(v) => setParam('tab', v)} options={[{ value: 'trend', label: 'Trend' }, { value: 'runs', label: 'Runs' }, { value: 'system', label: 'Disks' }]} />} />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Panel title={<span className="flex items-center gap-1.5"><Zap className="size-3.5" aria-hidden />Latest verdict</span>} subtitle="harness-reported">
          {latest ? <div className="space-y-1 text-[13px]"><Verdict v={latest.verdict} passed={latest.passed} failed={latest.failed} /><div className="mono text-[12px] text-muted">{latest.stamp}</div><div className="text-[12px] text-subtle"><Time iso={latest.occurred_at} rel /></div></div>
            : <div className="text-[13px] text-muted">No verification report indexed yet.</div>}
        </Panel>
        <Panel title={<span className="flex items-center gap-1.5"><AppWindow className="size-3.5" aria-hidden />{app.label}</span>} subtitle="process-observed">
          {!app.configured ? <div className="text-[13px] text-muted">Not watched. Name its processes in <span className="mono">Tools/otto_profile.json</span> (watch_processes).</div>
            : app.running ? <div className="space-y-1 text-[13px]"><Badge tone="ok" icon={<ActivityIcon className="size-3" />}>running</Badge> <span className="text-subtle">pid {app.pids.join(', ')} · {fmtBytes(app.memKb * 1024)}</span></div>
            : <div className="text-[13px]"><Badge>not running</Badge></div>}
        </Panel>
        <Panel title={<span className="flex items-center gap-1.5"><Hammer className="size-3.5" aria-hidden />Build</span>} subtitle="process-observed">
          <div className="text-[13px]">{app.building ? <Badge tone="info">{app.building} build process{app.building === 1 ? '' : 'es'} active</Badge> : <Badge>idle</Badge>}</div>
        </Panel>
        <Panel title={<span className="flex items-center gap-1.5"><HardDrive className="size-3.5" aria-hidden />Disks</span>} subtitle="statfs">
          <ul className="space-y-1 text-[13px]">{sys.data.drives.map((d) => <li key={d.drive} className="flex items-center gap-2"><span className="mono">{d.drive}</span>{!d.mounted ? <Badge tone="warn">unmounted</Badge> : d.belowStopLine ? <Badge tone="crit" icon={<AlertTriangle className="size-3" />}>below stop line</Badge> : <Badge tone="ok">ok</Badge>}<span className="ml-auto tnum">{d.mounted ? `${fmtNum(d.freeGb)} GB free` : '—'}</span></li>)}</ul>
        </Panel>
      </div>

      {tab === 'trend' && <Trend runs={runs} loading={nightlies.loading} busyReason={busyReason} onRun={run} />}
      {tab === 'runs' && <Runs runs={runs} selected={route.params.get('nightly')} busyReason={busyReason} onRun={run} />}
      {tab === 'system' && <Disks drives={sys.data.drives} />}
      <ActionDialog request={action} onClose={() => setAction(null)} onDone={() => { sys.reload(); nightlies.reload(); }} />
    </div>
  );
}

function Trend({ runs, loading, busyReason, onRun }: { runs: Nightly[]; loading: boolean; busyReason: string | null; onRun: (h: string) => void }) {
  const latest = runs[runs.length - 1];
  return (
    <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
      <Panel className="report-card" title={<span className="flex items-center gap-1.5"><Zap className="size-3.5" aria-hidden />Verdict trend</span>} subtitle="harness-reported · RESULTS.md per run"
        actions={<Button size="sm" variant="subtle" disabledReason={busyReason} onClick={() => onRun('verify')}>Run verification…</Button>}>
        {loading ? <Skeleton /> : !runs.length ? <EmptyState title="No verification runs indexed" detail="Reports are read from <evidence root>/nightly/<stamp>/RESULTS.md." /> : (
          <>
            <ChartFrame title="Checks passed and failed per run" subtitle="✕ marks a RED run · click a column for its checks"
              table={<DataTable head={['Run', 'Verdict', 'Passed', 'Failed', 'Tree']} rows={runs.slice().reverse().map((r) => [r.stamp, r.verdict ?? '—', r.passed, r.failed, short(r.commit_ref)])} />}>
              <VerdictColumns data={runs.map((r) => ({ id: r.id, label: r.stamp, passed: r.passed ?? 0, failed: r.failed ?? 0, verdict: r.verdict, href: `#/verification?tab=runs&nightly=${encodeURIComponent(r.id)}` }))} />
            </ChartFrame>
            {latest && <div className="mt-3 text-[12.5px] flex flex-wrap items-center gap-2">Latest <Verdict v={latest.verdict} passed={latest.passed} failed={latest.failed} /> <span className="mono">{latest.stamp}</span> · tree <a className="mono text-accent underline" href={`#/git?commit=${latest.commit_ref}`}>{short(latest.commit_ref)}</a>{latest.checks?.suites ? ` · suites ${latest.checks.suites.passed}/${latest.checks.suites.total}` : ''}</div>}
          </>
        )}
      </Panel>
      <SuiteCharts />
    </div>
  );
}

function SuiteCharts() {
  const { data, loading } = useApi<{ series: Array<{ test: string; checks: number | null; verdict: string; stamp: string }> }>('/api/verification/selftests', { refreshOn: ['ingest'] });
  if (loading || !data) return <Panel title="Suite check counts"><Skeleton /></Panel>;
  const names = [...new Set(data.series.map((s) => s.test))].sort();
  return (
    <Panel className="report-card" title="Suite check counts" subtitle="harness-reported · from each report's “<suite> SELFTEST PASS | N checks” lines">
      {!names.length ? <EmptyState title="No suite lines indexed" detail="A report line like “billing SELFTEST PASS | 52 checks” becomes a series here." /> : (
        <div className="grid gap-5">
          {names.map((name) => {
            const rows = data.series.filter((s) => s.test === name);
            const pts = rows.map((s) => ({ x: s.stamp.slice(5, 10), y: s.checks, label: `${s.stamp} · ${s.verdict}` }));
            const latest = pts[pts.length - 1]?.y;
            return (
              <ChartFrame key={name} title={`${name} checks`} subtitle={<>latest {latest ?? '—'} · {rows.length} run{rows.length === 1 ? '' : 's'}</>}
                table={<DataTable head={['Run', 'Checks', 'Verdict']} rows={rows.slice().reverse().map((s) => [s.stamp, s.checks ?? '—', s.verdict])} />}>
                <StepLine points={pts} yLabel={`${name} checks`} />
              </ChartFrame>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function Runs({ runs, selected, busyReason, onRun }: { runs: Nightly[]; selected: string | null; busyReason: string | null; onRun: (h: string) => void }) {
  const h = useApi<{ runs: HarnessRun[] }>('/api/verification/harness', { refreshOn: ['ingest'] });
  const list = runs.slice().reverse();
  const sel = list.find((r) => r.id === selected) ?? list[0];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {[['verify_quick', 'Quick verification'], ['verify', 'Full verification'], ['soak', 'Soak']].map(([k, l]) => <Button key={k} size="sm" disabledReason={busyReason} onClick={() => onRun(k)}>Run {l}…</Button>)}
      </div>
      <div className="grid gap-4 xl:grid-cols-[320px_1fr]">
        <Panel title="Runs" bodyClass="p-0">
          <ul className="divide-y divide-[var(--border)] max-h-[520px] overflow-y-auto scroll-thin">{list.map((r) => (
            <li key={r.id}><button type="button" onClick={() => setParam('nightly', r.id)} className={cx('w-full flex items-center gap-2 px-4 py-2 text-left hover:bg-hover cursor-pointer', sel?.id === r.id && 'bg-accent-soft')}><Verdict v={r.verdict} passed={r.passed} failed={r.failed} /><span className="mono text-[12.5px]">{r.stamp}</span>{r.report_present ? <Badge tone="notice">report</Badge> : null}</button></li>
          ))}</ul>
        </Panel>
        {sel ? (
          <Panel title={<span className="mono">Run {sel.stamp}</span>} subtitle={<>RESULTS.md · <Time iso={sel.occurred_at} /> · tree <a className="mono text-accent underline" href={`#/git?commit=${sel.commit_ref}`}>{short(sel.commit_ref)}</a> · {sel.folder}</>}>
            <ul className="space-y-1 text-[13px]">{sel.checks?.checks.map((c, i) => <li key={i} className="flex items-start gap-2">{c.ok ? <CheckCircle2 className="size-4 text-ok shrink-0 mt-0.5" aria-label="passed" /> : <XCircle className="size-4 text-err shrink-0 mt-0.5" aria-label="failed" />}<span className={cx(!c.ok && 'font-medium')}>{c.text}</span></li>)}</ul>
            <a className="inline-block mt-3 text-[12.5px] text-accent underline" href={`#/artifacts?folder=${encodeURIComponent(`nightly/${sel.stamp}`)}`}>Evidence from this run</a>
          </Panel>
        ) : <Panel><EmptyState title="No run selected" /></Panel>}
      </div>
      <Panel title="Harness runs" subtitle="soak, verify and any other <kind>/<stamp>/RESULT.md (harness-reported)" bodyClass="p-0">
        <div className="overflow-x-auto scroll-thin">
          <table className="w-full text-[12.5px] min-w-[720px]">
            <thead><tr className="text-left text-subtle border-b hairline"><th className="px-4 py-1.5 font-medium">Run</th><th className="px-2 font-medium">Verdict</th><th className="px-2 font-medium">Failed checks</th><th className="px-4 font-medium">When</th></tr></thead>
            <tbody>{h.data?.runs.map((r) => (
              <tr key={r.id} className="border-b hairline last:border-0 align-top">
                <td className="px-4 py-1.5"><div>{r.title}</div><div className="mono text-[11px] text-subtle">{r.kind}/{r.stamp}</div></td>
                <td className="px-2 py-1.5">{r.verdict ? <Verdict v={r.verdict} passed={r.passed} failed={r.failed} /> : <Badge>measurements</Badge>}</td>
                <td className="px-2 py-1.5 text-muted">{r.checks?.checks.filter((c) => !c.ok).map((c) => c.text).join(' · ') || '—'}</td>
                <td className="px-4 py-1.5 whitespace-nowrap"><Time iso={r.occurred_at} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {!h.loading && !h.data?.runs.length ? <div className="px-4 py-3 text-[12.5px] text-subtle">No harness runs indexed yet.</div> : null}
      </Panel>
    </div>
  );
}

function Disks({ drives }: { drives: Drive[] }) {
  return (
    <Panel title={<span className="flex items-center gap-1.5"><HardDrive className="size-3.5" aria-hidden />Disks</span>} subtitle="Agents stop and report when free space falls under the stop line.">
      <ul className="space-y-3">{drives.map((d) => (
        <li key={d.drive} className="text-[13px]">
          <div className="flex items-center gap-2"><span className="mono">{d.drive}</span>{!d.mounted ? <Badge tone="warn">unmounted</Badge> : d.belowStopLine ? <Badge tone="crit" icon={<AlertTriangle className="size-3" />}>below stop line</Badge> : <Badge tone="ok">ok</Badge>}<span className="ml-auto tnum">{d.mounted ? `${fmtNum(d.freeGb)} GB free of ${fmtNum(d.totalGb)}` : '—'}</span></div>
          {d.mounted && d.totalGb ? <div className="h-2 mt-1 rounded-full bg-surface-3 overflow-hidden" role="meter" aria-label={`${d.drive} used`} aria-valuemin={0} aria-valuemax={d.totalGb} aria-valuenow={d.totalGb - (d.freeGb ?? 0)}><div className="h-full bg-accent" style={{ width: `${((d.totalGb - (d.freeGb ?? 0)) / d.totalGb) * 100}%` }} /></div> : null}
        </li>
      ))}</ul>
    </Panel>
  );
}
