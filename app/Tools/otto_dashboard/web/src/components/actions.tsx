import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert, TerminalSquare, CheckCircle2, XCircle, Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import { Badge, Button, DiffView, Modal, inputCls, cx, useToast } from './ui';

export interface ActionRequest { kind: string; params: Record<string, unknown> }
interface Plan { id: string; kind: string; title: string; description: string; command: string[]; cwd: string | null; diff: string | null; target: string | null; checks: Array<{ name: string; ok: boolean; detail: string }>; blocked: string | null; askFirst: string[]; reversible: string; expiresAt: string }

/**
 * Every consequential action goes through this dialog: exact command, target, diff, lock checks, and a typed
 * confirmation code. Nothing is executed before "Approve".
 */
export function ActionDialog({ request, onClose, onDone }: { request: ActionRequest | null; onClose: () => void; onDone?: (r: { auditId: number; status: string }) => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ auditId: number; status: string } | null>(null);
  const toast = useToast();

  useEffect(() => {
    setPlan(null); setErr(null); setConfirm(''); setResult(null);
    if (!request) return;
    api.post<Plan>('/api/actions/plan', request).then(setPlan).catch((e) => setErr((e as Error).message));
  }, [request]);

  const code = plan?.id.slice(0, 6) ?? '';
  const approve = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const r = await api.post<{ auditId: number; status: string }>(`/api/actions/${plan.id}/approve`, { confirm });
      setResult(r);
      toast({ tone: r.status === 'succeeded' ? 'ok' : r.status === 'running' ? 'info' : 'err', text: `${plan.title}: ${r.status}` });
      onDone?.(r);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const reason = !plan ? 'planning' : plan.blocked ? `blocked: ${plan.blocked}` : confirm !== code ? `type ${code} to confirm` : null;
  return (
    <Modal open={!!request} onOpenChange={(v) => !v && onClose()} wide title={plan?.title ?? 'Preparing action…'} description="Review exactly what will happen. Nothing runs until you approve."
      footer={result ? <Button onClick={onClose} variant="primary">Close</Button> : <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={approve} loading={busy} disabledReason={reason} icon={<ShieldCheck className="size-4" />}>Approve and run</Button>
      </>}>
      {err && <div role="alert" className="mb-3 border-l-2 border-err bg-err-soft px-3 py-2 text-[13px] text-err">{err}</div>}
      {!plan && !err && <div className="flex items-center gap-2 text-muted text-[13px]"><Loader2 className="size-4 animate-spin" />Checking locks and computing the change…</div>}
      {plan && (
        <div className="space-y-4">
          <p className="text-[13px] text-muted">{plan.description}</p>
          <div>
            <div className="panel-title mb-1.5 flex items-center gap-1.5"><TerminalSquare className="size-3.5" aria-hidden />Exact steps{plan.cwd ? <span className="font-normal text-subtle"> · in {plan.cwd}</span> : null}</div>
            <ol className="rounded-lg border hairline bg-bg-elev p-3 space-y-1 mono text-[12px]">{plan.command.map((c, i) => <li key={i} className="break-all"><span className="text-subtle select-none">{i + 1}. </span>{c}</li>)}</ol>
          </div>
          <div>
            <div className="panel-title mb-1.5">Pre-flight checks</div>
            <ul className="space-y-1">{plan.checks.map((c) => (
              <li key={c.name} className="flex items-start gap-2 text-[12.5px]">
                {c.ok ? <CheckCircle2 className="size-4 text-ok shrink-0 mt-px" aria-label="passed" /> : <XCircle className="size-4 text-err shrink-0 mt-px" aria-label="failed" />}
                <span><span className="font-medium">{c.name}</span> <span className="text-muted break-all">— {c.detail}</span></span>
              </li>
            ))}</ul>
          </div>
          {plan.diff && <div><div className="panel-title mb-1.5">Change to {plan.target}</div><DiffView text={plan.diff} /></div>}
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className="text-subtle">Reversible:</span><span>{plan.reversible}</span>
            {plan.askFirst.map((t) => <Badge key={t} tone="amber" icon={<ShieldAlert className="size-3" />}>ASK FIRST: {t}</Badge>)}
          </div>
          {!result && !plan.blocked && (
            <div className="rounded-lg border border-line-strong p-3">
              <label htmlFor="confirm-code" className="block text-[12.5px] mb-1.5">Type <span className="mono font-semibold text-accent">{code}</span> to approve this one action (expires {new Date(plan.expiresAt).toLocaleTimeString()}).</label>
              <input id="confirm-code" className={cx(inputCls, 'mono max-w-[160px]')} value={confirm} onChange={(e) => setConfirm(e.target.value.trim())} autoComplete="off" spellCheck={false} />
            </div>
          )}
          {result && (
            <div role="status" className={cx('border-l-2 px-3 py-2.5 text-[13px]', result.status === 'succeeded' ? 'border-ok bg-ok-soft' : result.status === 'running' ? 'border-fg' : 'border-err bg-err-soft')}>
              Audit #{result.auditId}: <span className="font-semibold">{result.status}</span>. <a className="text-accent underline" href={`#/settings?tab=audit&audit=${result.auditId}`}>Open the audit entry</a> for the full output{result.status === 'succeeded' ? ' and commit hash' : ''}.
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
