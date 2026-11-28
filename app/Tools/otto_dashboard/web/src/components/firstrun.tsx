import { useState } from 'react';
import { CheckCircle2, ShieldCheck, Plug, Sparkles, Rocket } from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { Button, Modal, Segmented, StateBadge, Toggle, cx } from './ui';

interface Boot { dataDir: string; configPath: string; projectRoot: string; evidenceRoot: string }

/** First-run setup: confirm what is watched, choose privacy/AI/notification defaults. Safe defaults are pre-selected. */
export function FirstRun({ boot, onDone }: { boot: Boot; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const { data: sources } = useApi<{ sources: Array<{ id: string; label: string; state: string; detail: string | null }> }>('/api/sources', { refreshOn: ['source'], debounceMs: 800 });
  const { data: settings } = useApi<{ config: Record<string, any> }>('/api/settings');
  const [mode, setMode] = useState<'summary' | 'metadata'>('summary');
  const [provider, setProvider] = useState<'none' | 'claude-cli'>('none');
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    setBusy(true);
    try {
      if (settings) {
        const c = structuredClone(settings.config);
        c.claude.sessionMode = mode; c.ai.provider = provider; c.notifications.enabled = notify;
        await api.put('/api/settings', c);
      }
      await api.put('/api/ui-state/setup.completed', { value: new Date().toISOString() });
      onDone();
    } finally { setBusy(false); }
  };
  const steps = [
    { title: 'Welcome to Mission Control', icon: <Rocket className="size-5" /> },
    { title: 'What it watches', icon: <Plug className="size-5" /> },
    { title: 'Privacy and AI', icon: <ShieldCheck className="size-5" /> },
    { title: 'Ready', icon: <Sparkles className="size-5" /> },
  ];
  return (
    <Modal open onOpenChange={() => {}} title={steps[step].title} description={`Setup · step ${step + 1} of ${steps.length}`}
      footer={<>
        <div className="mr-auto flex gap-1" aria-hidden>{steps.map((_, i) => <span key={i} className={cx('h-1.5 w-6 rounded-full', i <= step ? 'bg-[var(--chart)]' : 'bg-surface-3')} />)}</div>
        {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}>Back</Button>}
        {step < steps.length - 1 ? <Button variant="primary" onClick={() => setStep(step + 1)}>Continue</Button> : <Button variant="primary" loading={busy} onClick={finish}>Open Mission Control</Button>}
      </>}>
      {step === 0 && (
        <div className="space-y-3 text-[13.5px]">
          <p>Mission Control is a local lens on this project: it reads the project, git, the evidence folder, the watched app and Claude Code activity, and keeps a permanent journal.</p>
          <ul className="space-y-1.5 text-muted">
            <li className="flex gap-2"><CheckCircle2 className="size-4 text-ok shrink-0 mt-0.5" />Read-only by default. Writing to the project is always a gated action you approve, with a diff, lock checks and a commit.</li>
            <li className="flex gap-2"><CheckCircle2 className="size-4 text-ok shrink-0 mt-0.5" />Runs on 127.0.0.1 only. Nothing leaves this machine unless you turn on an AI provider or phone push.</li>
            <li className="flex gap-2"><CheckCircle2 className="size-4 text-ok shrink-0 mt-0.5" />The project's files stay the authority. The app never deletes project files, evidence, git history or archives.</li>
          </ul>
        </div>
      )}
      {step === 1 && (
        <div className="space-y-3 text-[13px]">
          <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-[12.5px]"><dt className="text-subtle">Project</dt><dd className="mono break-all">{boot.projectRoot}</dd><dt className="text-subtle">Evidence</dt><dd className="mono break-all">{boot.evidenceRoot}</dd><dt className="text-subtle">App data</dt><dd className="mono break-all">{boot.dataDir}</dd><dt className="text-subtle">Config</dt><dd className="mono break-all">{boot.configPath}</dd></dl>
          <ul className="rounded-lg border hairline divide-y divide-[var(--border)] max-h-64 overflow-y-auto scroll-thin">{sources?.sources.map((s) => <li key={s.id} className="flex items-center gap-2 px-3 py-1.5"><span className="flex-1 truncate">{s.label}</span><StateBadge state={s.state} /></li>)}</ul>
          <p className="text-[12px] text-subtle">Disconnected sources are fine: each shows setup steps in Settings → Sources and the rest keeps working.</p>
        </div>
      )}
      {step === 2 && (
        <div className="space-y-4 text-[13px]">
          <div><div className="font-medium mb-1">Claude Code sessions</div><Segmented label="Session mode" value={mode} onChange={setMode} options={[{ value: 'summary', label: 'Summary (redacted excerpts)' }, { value: 'metadata', label: 'Metadata only' }]} /></div>
          <div><div className="font-medium mb-1">AI provider for JARVIS</div><Segmented label="AI provider" value={provider} onChange={setProvider} options={[{ value: 'none', label: 'None — computed digests' }, { value: 'claude-cli', label: 'Local Claude Code CLI' }]} /><p className="text-[12px] text-muted mt-1">The spoken briefing works either way, offline. A provider only adds written answers, with a preview and a hard budget.</p></div>
          <Toggle checked={notify} onChange={setNotify} label="Desktop notifications for nightly RED, crashes, decisions, stopped agents, low disk and stale locks" description="Generic text only. Change any time in Settings." />
        </div>
      )}
      {step === 3 && (
        <div className="space-y-2 text-[13.5px]">
          <p>You're set. A few things worth knowing:</p>
          <ul className="list-disc pl-5 text-muted space-y-1"><li><strong className="text-fg">Ctrl+K</strong> searches everything; <strong className="text-fg">Ctrl+J</strong> captures a journal entry.</li><li><strong className="text-fg">Brief me</strong> on the Overview reads last night's build aloud.</li><li>The Requirements page shows what is verified, and what is not yet.</li></ul>
        </div>
      )}
    </Modal>
  );
}
