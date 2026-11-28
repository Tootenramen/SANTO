import { useEffect, useMemo, useState } from 'react';
import { Settings as Cog, Plug, ShieldCheck, Sparkles, Bell, DatabaseBackup, ScrollText, Stethoscope, Palette, RefreshCw, PauseCircle, PlayCircle, Download, Trash2, RotateCcw, CheckCircle2, XCircle, FlaskConical, Power } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useRoute, setParam, useLocalStorage } from '../lib/hooks';
import { Badge, Button, EmptyState, ErrorState, Field, Modal, PageHeader, Panel, Segmented, Skeleton, StateBadge, Time, Toggle, inputCls, cx, useToast } from '../components/ui';
import { ChartFrame, DataTable, MetricCard } from '../components/charts';
import { fmtBytes, fmtNum, relTime, localDay } from '../lib/format';

type Tab = 'general' | 'sources' | 'privacy' | 'ai' | 'notifications' | 'backups' | 'audit' | 'diagnostics';
const TABS: Array<{ id: Tab; label: string; icon: JSX.Element }> = [
  { id: 'general', label: 'General', icon: <Palette className="size-3.5" /> }, { id: 'sources', label: 'Sources', icon: <Plug className="size-3.5" /> },
  { id: 'privacy', label: 'Privacy & data', icon: <ShieldCheck className="size-3.5" /> }, { id: 'ai', label: 'AI provider', icon: <Sparkles className="size-3.5" /> },
  { id: 'notifications', label: 'Notifications', icon: <Bell className="size-3.5" /> }, { id: 'backups', label: 'Backups', icon: <DatabaseBackup className="size-3.5" /> },
  { id: 'audit', label: 'Audit log', icon: <ScrollText className="size-3.5" /> }, { id: 'diagnostics', label: 'Diagnostics', icon: <Stethoscope className="size-3.5" /> },
];

export interface Config { [k: string]: any }

export default function Settings() {
  const route = useRoute();
  const tab = (route.params.get('tab') as Tab) ?? 'general';
  const { data, error, loading, reload } = useApi<{ config: Config; path: string; dataDir: string; errors: string[] }>('/api/settings');
  const [draft, setDraft] = useState<Config | null>(null);
  const [restartNeeded, setRestartNeeded] = useState(false);
  const toast = useToast();
  useEffect(() => { if (data) setDraft(structuredClone(data.config)); }, [data]);
  const dirty = useMemo(() => !!data && !!draft && JSON.stringify(data.config) !== JSON.stringify(draft), [data, draft]);
  const set = (path: string, value: unknown) => setDraft((d) => { const c = structuredClone(d!); const keys = path.split('.'); let o = c; for (const k of keys.slice(0, -1)) o = o[k]; o[keys[keys.length - 1]] = value; return c; });
  const save = async () => {
    try { const r = await api.put<{ needsRestart: boolean }>('/api/settings', draft); toast({ tone: 'ok', text: r.needsRestart ? 'Saved. Some changes apply after a restart.' : 'Saved and applied.' }); setRestartNeeded(r.needsRestart); reload(); }
    catch (e) { toast({ tone: 'err', text: (e as Error).message }); }
  };
  if (error) return <ErrorState error={error} retry={reload} />;
  if (loading || !draft || !data) return <Skeleton lines={12} />;
  return (
    <div>
      <PageHeader title="Settings" subtitle={<>Config: <span className="mono">{data.path}</span> · data: <span className="mono">{data.dataDir}</span> (outside the repo, not synced by OneDrive)</>}
        actions={<>
          {restartNeeded && <Button size="sm" variant="subtle" icon={<Power className="size-3.5" />} onClick={async () => { await api.post('/api/system/restart'); toast({ tone: 'info', text: 'Restarting… reload this page in a few seconds.' }); }}>Restart service</Button>}
          <Button size="sm" variant="ghost" disabledReason={!dirty ? 'no unsaved changes' : null} onClick={() => setDraft(structuredClone(data.config))}>Discard</Button>
          <Button size="sm" variant="primary" disabledReason={!dirty ? 'no unsaved changes' : null} onClick={save}>Save changes</Button>
        </>} />
      {data.errors.length > 0 && <div role="alert" className="mb-4 border-l-2 border-warn bg-warn-soft px-3 py-2 text-[12.5px] text-warn">{data.errors.join(' · ')}</div>}
      <div className="grid gap-4 lg:grid-cols-[210px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="panel p-2 self-start lg:sticky lg:top-16">
          {TABS.map((t) => <button key={t.id} type="button" aria-current={tab === t.id} onClick={() => setParam('tab', t.id)} className={cx('w-full flex items-center gap-2 px-2.5 h-8 rounded-md text-[13px] text-left cursor-pointer', tab === t.id ? 'bg-accent-soft text-fg' : 'text-muted hover:bg-hover hover:text-fg')}>{t.icon}{t.label}</button>)}
        </nav>
        <div className="min-w-0 space-y-4">
          {tab === 'general' && <General draft={draft} set={set} />}
          {tab === 'sources' && <Sources draft={draft} set={set} />}
          {tab === 'privacy' && <Privacy draft={draft} set={set} />}
          {tab === 'ai' && <AI draft={draft} set={set} />}
          {tab === 'notifications' && <Notifications draft={draft} set={set} />}
          {tab === 'backups' && <Backups />}
          {tab === 'audit' && <Audit focus={route.params.get('audit')} />}
          {tab === 'diagnostics' && <Diagnostics />}
        </div>
      </div>
    </div>
  );
}

type SectionProps = { draft: Config; set: (p: string, v: unknown) => void };

function General({ draft, set }: SectionProps) {
  const [theme, setTheme] = useLocalStorage<string>('ottomc.theme', draft.theme);
  const [density, setDensity] = useLocalStorage<string>('ottomc.density', draft.density);
  const [skin, setSkin] = useLocalStorage<string>('ottomc.skin', draft.skin);
  const [motion, setMotion] = useLocalStorage<string>('ottomc.motion', 'system');
  const zones = useMemo(() => { try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone'); } catch { return ['UTC']; } }, []);
  const apply = (fn: (v: string) => void, key: string) => (v: string) => { fn(v); set(key, v); setTimeout(() => window.location.reload(), 50); };
  return (
    <>
      <Panel title="Appearance" subtitle="Applies immediately in this browser; saving also makes it the default for new browsers.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Theme">{() => <Segmented label="Theme" value={theme} onChange={apply(setTheme, 'theme')} options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'System' }]} />}</Field>
          <Field label="Density">{() => <Segmented label="Density" value={density} onChange={apply(setDensity, 'density')} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />}</Field>
          <Field label="Skin (optional, keeps AA contrast)">{() => <Segmented label="Skin" value={skin} onChange={apply(setSkin, 'skin')} options={[{ value: 'none', label: 'Mission Control' }, { value: 'jarvis', label: 'JARVIS HUD' }, { value: 'bbs', label: 'BBS / ANSI' }]} />}</Field>
          <Field label="Motion">{() => <Segmented label="Motion" value={motion} onChange={(v) => { setMotion(v); window.location.reload(); }} options={[{ value: 'system', label: 'Follow system' }, { value: 'reduce', label: 'Reduce' }]} />}</Field>
        </div>
      </Panel>
      <Panel title="Time">
        <Field label="Display timezone" hint="Everything is stored in UTC and shown in this timezone. Hover any time for UTC.">
          {(id) => <select id={id} className={cx(inputCls, 'max-w-sm')} value={draft.timezone} onChange={(e) => set('timezone', e.target.value)}><option value="system">System ({Intl.DateTimeFormat().resolvedOptions().timeZone})</option>{zones.map((z) => <option key={z}>{z}</option>)}</select>}
        </Field>
      </Panel>
      <Panel title="Project">
        <dl className="text-[12.5px] grid grid-cols-[160px_1fr] gap-y-1.5">
          <dt className="text-subtle">Project root</dt><dd className="mono break-all">{draft.project.root}</dd>
          <dt className="text-subtle">Evidence root</dt><dd className="mono break-all">{draft.evidence.root}</dd>
          <dt className="text-subtle">Frozen archives (never read)</dt><dd className="mono break-all">{draft.project.frozenArchives.join(' · ')}</dd>
          <dt className="text-subtle">Watched subtrees</dt><dd className="mono break-all">{draft.project.watch.join(', ')}</dd>
          <dt className="text-subtle">Write-back agent name</dt><dd className="mono">{draft.actions.agentName}</dd>
        </dl>
        <p className="text-[11.5px] text-subtle mt-3">Edit these in config.json (see config.example.json); they apply after a restart.</p>
      </Panel>
      <DemoPanel draft={draft} set={set} />
    </>
  );
}

function DemoPanel({ draft, set }: SectionProps) {
  const toast = useToast();
  return (
    <Panel title={<span className="flex items-center gap-1.5"><FlaskConical className="size-3.5" aria-hidden />Demo mode</span>}>
      <Toggle checked={draft.demo} onChange={(v) => set('demo', v)} label="Use a separate demo database with synthetic, labelled data" description="Never mixed with real history: demo mode opens demo.sqlite and stops all real ingestion. Requires a restart." />
      {draft.demo && <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={async () => { try { await api.post('/api/demo/reset'); toast({ tone: 'ok', text: 'Demo data reset' }); } catch (e) { toast({ tone: 'err', text: (e as Error).message }); } }}>Reset demo data</Button>}
    </Panel>
  );
}

interface Source { id: string; kind: string; label: string; state: string; detail: string | null; lastSuccessAt: string | null; lastError: string | null; items: number; limitations: string | null }
const SETUP: Record<string, string[]> = {
  evidence: ['Mount the evidence drive, or create the folder', 'Or set evidence.root in config.json', 'Settings → Sources → Test'],
  'app-processes': ['Add watch_processes (and optionally watch_build_regex) to Tools/otto_profile.json', 'Then restart Mission Control: the profile is read at start'],
  git: ['Check project.root in config.json points at the project', 'git must be on PATH'],
  'claude-sessions': ['Claude Code must have run at least once on this machine (~/.claude/projects)'],
};

function Sources({ draft, set }: SectionProps) {
  const { data, reload } = useApi<{ sources: Source[]; paused: boolean; stats: Record<string, any> }>('/api/sources', { refreshOn: ['source'], debounceMs: 1000 });
  const cov = useApi<{ tz: string; days: number; grid: Record<string, Record<string, number>>; sources: Array<{ source_id: string; first: string; last: string }>; note: string }>('/api/coverage?days=30');
  const [tests, setTests] = useState<Record<string, { ok: boolean; detail: string; ms: number } | 'running'>>({});
  const toast = useToast();
  const test = async (id: string) => { setTests((t) => ({ ...t, [id]: 'running' })); try { const r = await api.post<{ ok: boolean; detail: string; ms: number }>(`/api/sources/${id}/test`); setTests((t) => ({ ...t, [id]: r })); } catch (e) { setTests((t) => ({ ...t, [id]: { ok: false, detail: (e as Error).message, ms: 0 } })); } };
  const toggleDisabled = (adapter: string, on: boolean) => set('disabledSources', on ? draft.disabledSources.filter((x: string) => x !== adapter) : [...draft.disabledSources, adapter]);
  const adapterOf = (id: string) => id.startsWith('app') ? 'app' : id.startsWith('claude') || id === 'scheduled-tasks' ? 'claude' : id;
  return (
    <>
      <Panel title="Source health" subtitle="State, last successful collection, and what each source can and cannot see" actions={data?.paused
        ? <Button size="sm" variant="subtle" icon={<PlayCircle className="size-3.5" />} onClick={async () => { await api.post('/api/ingest/resume'); reload(); }}>Resume ingestion</Button>
        : <Button size="sm" variant="ghost" icon={<PauseCircle className="size-3.5" />} onClick={async () => { await api.post('/api/ingest/pause'); toast({ tone: 'info', text: 'Ingestion paused; history intact' }); reload(); }}>Pause ingestion</Button>} bodyClass="p-0">
        <ul className="divide-y divide-[var(--border)]">
          {data?.sources.map((s) => {
            const t = tests[s.id];
            const adapter = adapterOf(s.id);
            return (
              <li key={s.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium">{s.label}</span><StateBadge state={s.state} />
                  <span className="text-[11.5px] text-subtle">last success {s.lastSuccessAt ? relTime(s.lastSuccessAt) : 'never'}</span>
                  <span className="ml-auto flex items-center gap-2">
                    {['git', 'files', 'docs', 'evidence', 'locks', 'app', 'claude', 'system'].includes(adapter) && <label className="flex items-center gap-1.5 text-[12px] text-muted cursor-pointer"><input type="checkbox" checked={!draft.disabledSources.includes(adapter)} onChange={(e) => toggleDisabled(adapter, e.target.checked)} />enabled</label>}
                    <Button size="sm" loading={t === 'running'} onClick={() => test(s.id)}>Test</Button>
                  </span>
                </div>
                <div className="text-[12.5px] text-muted mt-0.5">{s.detail}</div>
                {s.lastError && <div className="text-[12px] text-err mt-0.5">Last error: {s.lastError}</div>}
                {t && t !== 'running' && <div role="status" className={cx('text-[12px] mt-1 flex items-center gap-1.5', t.ok ? 'text-ok' : 'text-err')}>{t.ok ? <CheckCircle2 className="size-3.5" /> : <XCircle className="size-3.5" />}{t.detail} <span className="text-subtle">({t.ms} ms)</span></div>}
                {s.state !== 'connected' && SETUP[s.id] && <ol className="list-decimal pl-5 text-[12px] text-muted mt-1">{SETUP[s.id].map((x) => <li key={x}>{x}</li>)}</ol>}
                <details className="mt-1"><summary className="text-[11.5px] text-subtle cursor-pointer">Capabilities and limitations</summary><p className="text-[12px] text-muted mt-1">{s.limitations}</p></details>
              </li>
            );
          })}
        </ul>
      </Panel>
      <Panel title="Evidence drive"><Toggle checked={draft.evidence.simulateUnmounted} onChange={(v) => set('evidence.simulateUnmounted', v)} label="Simulate Z: unmounted" description="Verification aid: the evidence source reports 'unmounted' and keeps its indexed history, exactly as when the drive is really gone." /></Panel>
      {cov.data && <Coverage data={cov.data} />}
    </>
  );
}

function Coverage({ data }: { data: { tz: string; days: number; grid: Record<string, Record<string, number>>; sources: Array<{ source_id: string; first: string; last: string }>; note: string } }) {
  const days = Array.from({ length: data.days }, (_, i) => localDay(new Date(Date.now() - (data.days - 1 - i) * 86400_000).toISOString()));
  const sources = data.sources.map((s) => s.source_id);
  const max = Math.max(1, ...Object.values(data.grid).flatMap((r) => Object.values(r)));
  const [hover, setHover] = useState<string | null>(null);
  return (
    <Panel className="report-card" title="Coverage per day" subtitle={`${data.note} Days in ${data.tz}.`}>
      <ChartFrame title="Events per source per day" subtitle={hover ?? 'Darker = more events; an empty cell inside a source\'s range is a gap, not proof of silence.'}
        table={<DataTable head={['Day', ...sources]} rows={days.slice().reverse().map((d) => [d, ...sources.map((s) => data.grid[d]?.[s] ?? 0)])} />}>
        <div className="overflow-x-auto scroll-thin">
          <table className="border-separate" style={{ borderSpacing: 2 }} aria-label="Coverage heatmap">
            <tbody>
              {sources.map((s) => {
                const range = data.sources.find((x) => x.source_id === s)!;
                return (
                  <tr key={s}>
                    <th scope="row" className="text-[11px] text-muted font-normal text-right pr-2 whitespace-nowrap">{s}</th>
                    {days.map((d) => {
                      const n = data.grid[d]?.[s] ?? 0;
                      const inRange = d >= localDay(range.first) && d <= localDay(range.last);
                      return <td key={d} tabIndex={0} aria-label={`${s} ${d}: ${n} events${!n && inRange ? ' (gap)' : ''}`} onMouseEnter={() => setHover(`${s} · ${d}: ${n} events${!n && inRange ? ' — gap' : ''}`)} onFocus={() => setHover(`${s} · ${d}: ${n} events`)}
                        className="size-3.5 rounded-[3px]" style={{ background: n ? `color-mix(in srgb, var(--chart) ${Math.round(20 + 80 * Math.sqrt(n / max))}%, var(--surface-2))` : inRange ? 'repeating-linear-gradient(45deg, var(--surface-3) 0 2px, transparent 2px 4px)' : 'var(--surface-2)' }} />;
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </ChartFrame>
    </Panel>
  );
}

function Privacy({ draft, set }: SectionProps) {
  const { data } = useApi<{ dataDir: string; database: { path: string; bytes: number }; thumbnailsBytes: number; backupsBytes: number; stored: string[]; neverStored: string[]; leavesMachine: string[]; redaction: string }>('/api/privacy');
  const [purge, setPurge] = useState<{ what: string; source?: string } | null>(null);
  const [confirm, setConfirm] = useState('');
  const toast = useToast();
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Database" value={fmtBytes(data?.database.bytes)} detail={<span className="mono break-all">{data?.database.path}</span>} />
        <MetricCard label="Thumbnail cache" value={fmtBytes(data?.thumbnailsBytes)} detail={`limit ${draft.retention.thumbnailsMaxMb} MB`} />
        <MetricCard label="App backups" value={fmtBytes(data?.backupsBytes)} detail={`keeps ${draft.retention.backupsKeep}`} />
      </div>
      <Panel title="What is stored, where, and what leaves this machine">
        <div className="grid gap-4 md:grid-cols-3 text-[12.5px]">
          <div><div className="panel-title mb-1">Stored (in {data?.dataDir})</div><ul className="list-disc pl-4 space-y-1 text-muted">{data?.stored.map((x) => <li key={x}>{x}</li>)}</ul></div>
          <div><div className="panel-title mb-1">Never stored</div><ul className="list-disc pl-4 space-y-1 text-muted">{data?.neverStored.map((x) => <li key={x}>{x}</li>)}</ul></div>
          <div><div className="panel-title mb-1">Leaves this machine</div><ul className="list-disc pl-4 space-y-1 text-muted">{data?.leavesMachine.map((x) => <li key={x}>{x}</li>)}</ul></div>
        </div>
        <p className="text-[12px] text-subtle mt-3">{data?.redaction}</p>
      </Panel>
      <Panel title="Claude Code sessions">
        <Segmented label="Session mode" value={draft.claude.sessionMode} onChange={(v) => set('claude.sessionMode', v)} options={[{ value: 'summary', label: 'Summary (redacted excerpts)' }, { value: 'metadata', label: 'Metadata only' }]} />
        <p className="text-[12px] text-muted mt-2">Metadata only keeps tool names, file paths, counts and times — no prompt or command text. Applies to newly ingested records after a restart; purge session events below to re-ingest in the new mode.</p>
      </Panel>
      <Panel title="Delete the app's own data" subtitle="Only Mission Control's database rows and caches. Never project files, Z: evidence, git history, memory files or archives.">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setPurge({ what: 'thumbnails' })}>Clear thumbnail cache…</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setPurge({ what: 'source-events', source: 'claude-sessions' })}>Delete Claude session events…</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setPurge({ what: 'assistant-log' })}>Delete assistant history…</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setPurge({ what: 'notifications' })}>Delete notifications…</Button>
        </div>
      </Panel>
      <Modal open={!!purge} onOpenChange={(v) => { if (!v) { setPurge(null); setConfirm(''); } }} title="Delete app data" description="Effects: rows leave the database and the search index. Existing app backups still contain them until pruned. Sources may re-ingest what still exists on disk."
        footer={<><Button variant="ghost" onClick={() => setPurge(null)}>Cancel</Button><Button variant="danger" disabledReason={confirm !== 'DELETE APP DATA' ? 'type DELETE APP DATA' : null} onClick={async () => { try { const r = await api.post<{ removed: number; effects: string }>('/api/app-data/purge', { ...purge, confirm }); toast({ tone: 'ok', text: `Removed ${r.removed}. ${r.effects}` }); } catch (e) { toast({ tone: 'err', text: (e as Error).message }); } setPurge(null); setConfirm(''); }}>Delete</Button></>}>
        <Field label='Type "DELETE APP DATA" to confirm'>{(id) => <input id={id} className={inputCls} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}</Field>
      </Modal>
    </>
  );
}

function AI({ draft, set }: SectionProps) {
  const hist = useApi<{ budget: { spent24hUsd: number; dailyUsd: number; perRequestUsd: number; remainingUsd: number } }>('/api/assistant/history');
  const [test, setTest] = useState<{ ok: boolean; detail: string } | null>(null);
  return (
    <>
      <Panel title="Provider" subtitle="Core features never need AI. With no provider, JARVIS answers with computed evidence digests and nothing leaves this machine.">
        <Segmented label="AI provider" value={draft.ai.provider} onChange={(v) => set('ai.provider', v)} options={[{ value: 'none', label: 'None (default)' }, { value: 'claude-cli', label: 'Local Claude Code CLI' }]} />
        {draft.ai.provider === 'claude-cli' && <p className="text-[12.5px] text-warn mt-2">Uses your existing Claude plan through the installed CLI in print mode, with tools disabled and no session persistence. The previewed, redacted evidence context is sent to Anthropic. No API key is stored here.</p>}
        <div className="grid gap-3 sm:grid-cols-3 mt-4">
          <Field label="Max USD per request">{(id) => <input id={id} type="number" min={0} max={5} step={0.05} className={inputCls} value={draft.ai.maxUsdPerRequest} onChange={(e) => set('ai.maxUsdPerRequest', Number(e.target.value))} />}</Field>
          <Field label="Daily USD budget (hard stop)">{(id) => <input id={id} type="number" min={0} max={50} step={0.5} className={inputCls} value={draft.ai.dailyUsdBudget} onChange={(e) => set('ai.dailyUsdBudget', Number(e.target.value))} />}</Field>
          <Field label="Max context characters">{(id) => <input id={id} type="number" min={2000} max={200000} step={1000} className={inputCls} value={draft.ai.maxContextChars} onChange={(e) => set('ai.maxContextChars', Number(e.target.value))} />}</Field>
        </div>
        <Toggle checked={draft.ai.requirePreview} onChange={(v) => set('ai.requirePreview', v)} label="Require a context preview before every request" description="You see exactly how many evidence items and characters will be sent, and confirm." />
        <div className="flex items-center gap-2 mt-2">
          <Button size="sm" onClick={async () => setTest(await api.post('/api/sources/ai/test'))}>Test provider</Button>
          {test && <span className={cx('text-[12.5px]', test.ok ? 'text-ok' : 'text-err')}>{test.detail}</span>}
        </div>
        {hist.data && <p className="text-[12px] text-muted mt-3">Spent in the last 24 h: ${hist.data.budget.spent24hUsd} of ${hist.data.budget.dailyUsd}.</p>}
      </Panel>
    </>
  );
}

function Notifications({ draft, set }: SectionProps) {
  const [browser, setBrowser] = useLocalStorage<string>('ottomc.browserNotify', 'off');
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const toast = useToast();
  const n = draft.notifications;
  const kinds: Array<[string, string]> = [['nightlyRed', 'Nightly RED'], ['decision', 'New decision waiting on you'], ['agentStopped', 'Agent stopped on a stop condition'], ['diskLow', 'Disk under the stop line'], ['staleLock', 'Lock older than 90 minutes']];
  return (
    <>
      <Panel title="Delivery" subtitle="Opt-in. Notification text is always generic — no file names, prompts or error text.">
        <Toggle checked={n.enabled} onChange={(v) => set('notifications.enabled', v)} label="Enable notifications outside the app" description="Every notification is always recorded in the in-app bell, whatever this says." />
        <Toggle checked={n.desktop} onChange={(v) => set('notifications.desktop', v)} label="Windows desktop toasts" />
        <Toggle checked={browser === 'on'} onChange={async (v) => { if (v && perm !== 'granted' && typeof Notification !== 'undefined') setPerm(await Notification.requestPermission()); setBrowser(v ? 'on' : 'off'); }} label="Browser notifications while this tab is in the background" description={`Permission: ${perm}`} />
        <Field label="Phone push via ntfy (optional, https topic URL)" hint="Only generic text is sent. Leave empty to keep everything on this machine.">{(id) => <input id={id} className={inputCls} value={n.ntfyTopicUrl} onChange={(e) => set('notifications.ntfyTopicUrl', e.target.value)} placeholder="https://ntfy.sh/your-private-topic" />}</Field>
        <div className="grid gap-3 sm:grid-cols-3 mt-3">
          <Field label="Quiet hours start">{(id) => <input id={id} type="time" className={inputCls} value={n.quietStart} onChange={(e) => set('notifications.quietStart', e.target.value)} />}</Field>
          <Field label="Quiet hours end">{(id) => <input id={id} type="time" className={inputCls} value={n.quietEnd} onChange={(e) => set('notifications.quietEnd', e.target.value)} />}</Field>
          <div className="pt-4"><Toggle checked={n.digest} onChange={(v) => set('notifications.digest', v)} label="Hourly digest" /></div>
        </div>
        <Button size="sm" className="mt-2" icon={<Bell className="size-3.5" />} onClick={async () => { const r = await api.post<{ desktop: string; ntfy: string }>('/api/notifications/test'); toast({ tone: 'info', text: `Desktop: ${r.desktop} · ntfy: ${r.ntfy}` }); }}>Send a test notification</Button>
      </Panel>
      <Panel title="What to notify about">{kinds.map(([k, label]) => <Toggle key={k} checked={n.kinds[k]} onChange={(v) => set(`notifications.kinds.${k}`, v)} label={label} />)}</Panel>
    </>
  );
}

function Backups() {
  const { data, reload } = useApi<{ backups: Array<{ id: string; at: string; bytes: number; sha256: string; counts: Record<string, number>; schema: number; attachments: number }>; dir: string; keep: number }>('/api/backups');
  const [busy, setBusy] = useState(false);
  const [restore, setRestore] = useState<string | null>(null);
  const [confirm, setConfirm] = useState('');
  const toast = useToast();
  return (
    <Panel title="App database backups" subtitle={`VACUUM INTO snapshots in ${data?.dir ?? '…'} · keeps the newest ${data?.keep ?? '?'}. Restores are verified with integrity_check and applied at the next start.`}
      actions={<Button size="sm" variant="primary" loading={busy} icon={<DatabaseBackup className="size-3.5" />} onClick={async () => { setBusy(true); try { const b = await api.post<{ id: string; bytes: number }>('/api/backups'); toast({ tone: 'ok', text: `Backup ${b.id} (${fmtBytes(b.bytes)})` }); reload(); } finally { setBusy(false); } }}>Back up now</Button>} bodyClass="p-0">
      {!data?.backups.length ? <EmptyState title="No backups yet" /> : (
        <ul className="divide-y divide-[var(--border)]">{data.backups.map((b) => (
          <li key={b.id} className="px-4 py-2.5 flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className="mono">{b.id}</span><Time iso={b.at} /><span className="tnum text-muted">{fmtBytes(b.bytes)}</span><span className="text-subtle">schema v{b.schema} · {fmtNum(b.counts.events)} events · {fmtNum(b.counts.journal)} journal · {b.attachments} attachments</span>
            <span className="ml-auto flex gap-1"><Button size="sm" icon={<RotateCcw className="size-3.5" />} onClick={() => setRestore(b.id)}>Restore…</Button><Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={async () => { if (window.confirm(`Delete app backup ${b.id}? This only removes Mission Control's own backup file.`)) { await api.del(`/api/backups/${b.id}?confirm=${b.id}`); reload(); } }}>Delete</Button></span>
          </li>
        ))}</ul>
      )}
      <Modal open={!!restore} onOpenChange={(v) => { if (!v) { setRestore(null); setConfirm(''); } }} title={`Restore ${restore}`} description="The current database is kept as *.pre-restore-<time>. The restore applies when the service restarts."
        footer={<><Button variant="ghost" onClick={() => setRestore(null)}>Cancel</Button><Button variant="primary" disabledReason={confirm !== 'RESTORE' ? 'type RESTORE' : null} onClick={async () => { try { const r = await api.post<{ message: string }>(`/api/backups/${restore}/restore`, { confirm }); toast({ tone: 'ok', text: r.message }); } catch (e) { toast({ tone: 'err', text: (e as Error).message }); } setRestore(null); setConfirm(''); }}>Schedule restore</Button></>}>
        <Field label='Type "RESTORE"'>{(id) => <input id={id} className={inputCls} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}</Field>
      </Modal>
    </Panel>
  );
}

function Audit({ focus }: { focus: string | null }) {
  const { data } = useApi<{ audit: Array<{ id: number; at: string; action: string; target: string | null; status: string; exit_code: number | null; commit_hash: string | null }>; note: string }>('/api/actions/audit', { refreshOn: ['action'] });
  const [open, setOpen] = useState<number | null>(focus ? Number(focus) : null);
  const detail = useApi<{ audit: { command: string; output: string | null; approved_at: string; finished_at: string | null; detail: { diff?: string } | null } }>(open ? `/api/actions/audit/${open}` : null, { refreshOn: ['action'] });
  return (
    <Panel title="Audit log" subtitle={data?.note} bodyClass="p-0">
      {!data?.audit.length ? <EmptyState title="No actions have been approved yet" detail="Every gated action you approve (write-back, harness runs, editor start/stop, hook install) is recorded here with its exact command and output." /> : (
        <ul className="divide-y divide-[var(--border)]">{data.audit.map((a) => (
          <li key={a.id}>
            <button type="button" onClick={() => setOpen(open === a.id ? null : a.id)} className={cx('w-full flex flex-wrap items-center gap-2 px-4 py-2 text-left text-[12.5px] hover:bg-hover cursor-pointer', open === a.id && 'bg-accent-soft')}>
              <span className="mono text-subtle">#{a.id}</span><Badge>{a.action}</Badge><span className="truncate flex-1">{a.target}</span>
              <Badge tone={a.status === 'succeeded' ? 'ok' : a.status === 'running' ? 'info' : 'err'}>{a.status}</Badge>{a.commit_hash && <a className="mono text-accent underline" href={`#/git?commit=${a.commit_hash}`}>{a.commit_hash.slice(0, 8)}</a>}<Time iso={a.at} />
            </button>
            {open === a.id && detail.data && (
              <div className="px-4 pb-3 space-y-2">
                <pre className="mono text-[11.5px] bg-bg-elev border hairline rounded-lg p-3 whitespace-pre-wrap">{detail.data.audit.command}</pre>
                <pre className="mono text-[11.5px] bg-bg-elev border hairline rounded-lg p-3 whitespace-pre-wrap max-h-80 overflow-auto scroll-thin">{detail.data.audit.output ?? '(no output yet)'}</pre>
              </div>
            )}
          </li>
        ))}</ul>
      )}
    </Panel>
  );
}

function Diagnostics() {
  const { data } = useApi<{ at: string; cpuPctOfOneCore: number | null; rssMb: number; heapMb: number; startupMs: number | null; uptimeS: number; fileIngestLatencyMs: { samples: number; p50: number | null; p95: number | null; note: string }; events: number; dbBytes: number; sseClients: number }>('/api/perf', { intervalMs: 15_000 });
  return (
    <>
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <MetricCard label="CPU (last 15 s, % of one core)" value={data?.cpuPctOfOneCore ?? '—'} detail="budget: under 1% idle" meter={data?.cpuPctOfOneCore !== null && data?.cpuPctOfOneCore !== undefined ? { value: Math.min(data.cpuPctOfOneCore, 5), max: 5 } : undefined} />
        <MetricCard label="Memory (RSS)" value={`${data?.rssMb ?? '—'} MB`} detail="budget: under 400 MB" meter={data ? { value: data.rssMb, max: 400 } : undefined} />
        <MetricCard label="File event → recorded" value={data?.fileIngestLatencyMs.p50 !== null && data?.fileIngestLatencyMs.p50 !== undefined ? `${data.fileIngestLatencyMs.p50} ms` : '—'} detail={`p95 ${data?.fileIngestLatencyMs.p95 ?? '—'} ms · ${data?.fileIngestLatencyMs.samples ?? 0} samples · budget under 2 s`} />
        <MetricCard label="Events stored" value={fmtNum(data?.events)} detail={`database ${fmtBytes(data?.dbBytes)} · started in ${data?.startupMs ?? '—'} ms`} />
      </div>
      <Panel title="Diagnostics bundle" subtitle="Versions, redacted config, source health, counts, performance and the last 300 app-log lines — secrets redacted.">
        <Button icon={<Download className="size-3.5" />} onClick={() => window.open('/api/diagnostics', '_blank')}>Download diagnostics JSON</Button>
        <p className="text-[12px] text-subtle mt-3 flex items-center gap-1.5"><RefreshCw className="size-3" aria-hidden />Measured live by the service itself; uptime {data?.uptimeS ?? '—'} s.</p>
      </Panel>
    </>
  );
}

export { Cog };
