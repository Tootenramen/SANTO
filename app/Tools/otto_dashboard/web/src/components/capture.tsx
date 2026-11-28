import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Button, Field, Modal, inputCls, textareaCls, useToast, cx } from './ui';

const KINDS: Array<{ id: string; label: string; hint: string }> = [
  { id: 'progress', label: 'Progress', hint: 'What moved forward' },
  { id: 'idea', label: 'Idea', hint: 'Something to try later' },
  { id: 'decision', label: 'Decision', hint: 'What you decided and why' },
  { id: 'blocker', label: 'Blocker', hint: 'What is stuck' },
  { id: 'question', label: 'Question', hint: 'Open question' },
  { id: 'playtest', label: 'Playtest', hint: 'Notes from playing a build' },
  { id: 'reference', label: 'Reference', hint: 'REFERENCE - never in Content (rule 8b)' },
  { id: 'intention', label: 'Next session', hint: 'Where to pick up' },
  { id: 'lesson', label: 'Lesson', hint: 'What you learned' },
];

export function QuickCapture({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [kind, setKind] = useState('progress');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [workstream, setWorkstream] = useState('');
  const [buildRef, setBuildRef] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  useEffect(() => {
    if (!open) return;
    try { const d = JSON.parse(localStorage.getItem('ottomc.captureDraft') || 'null'); if (d) { setKind(d.kind); setTitle(d.title); setBody(d.body); setWorkstream(d.workstream); setBuildRef(d.buildRef ?? ''); setTags(d.tags ?? ''); } } catch { /* ignore */ }
    setTimeout(() => titleRef.current?.focus(), 30);
  }, [open]);
  useEffect(() => { if (open) try { localStorage.setItem('ottomc.captureDraft', JSON.stringify({ kind, title, body, workstream, buildRef, tags })); } catch { /* ignore */ } }, [open, kind, title, body, workstream, buildRef, tags]);

  const save = async () => {
    if (!title.trim()) { setErr('A title is required'); return; }
    setBusy(true); setErr(null);
    try {
      await api.post('/api/journal', { kind, title: title.trim(), body, workstream: workstream || null, buildRef: buildRef || undefined, tags: tags.split(',').map((t) => t.trim()).filter(Boolean) });
      toast({ tone: 'ok', text: 'Saved to the journal' });
      setTitle(''); setBody(''); setBuildRef(''); setTags('');
      try { localStorage.removeItem('ottomc.captureDraft'); } catch { /* ignore */ }
      onOpenChange(false);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Quick capture" description="Goes straight into the journal as a human-written entry. Drafts survive closing this dialog."
      footer={<><span className="mr-auto text-[11.5px] text-subtle">Ctrl+Enter to save</span><Button variant="ghost" onClick={() => onOpenChange(false)}>Close</Button><Button variant="primary" onClick={save} loading={busy} disabledReason={!title.trim() ? 'add a title' : null}>Save entry</Button></>}>
      <div className="space-y-3" onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void save(); } }}>
        <div role="radiogroup" aria-label="Entry kind" className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} title={k.hint} onClick={() => setKind(k.id)}
              className={cx('h-7 px-2.5 rounded-md text-[12.5px] border transition-base cursor-pointer', kind === k.id ? 'bg-accent-soft text-accent border-accent/40' : 'border-line text-muted hover:text-fg hover:bg-hover')}>{k.label}</button>
          ))}
        </div>
        <p className="text-[12px] text-subtle -mt-1">{KINDS.find((k) => k.id === kind)?.hint}</p>
        <Field label="Title">{(id) => <input id={id} ref={titleRef} className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />}</Field>
        <Field label="Details" hint="Markdown is fine. Secrets are redacted if pasted.">{(id) => <textarea id={id} className={textareaCls} rows={6} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Workstream (optional)">{(id) => <input id={id} className={inputCls} value={workstream} onChange={(e) => setWorkstream(e.target.value)} placeholder="e.g. M1c, Lookdev" />}</Field>
          <Field label={kind === 'playtest' ? 'Build / commit played' : 'Build / commit (optional)'}>{(id) => <input id={id} className={cx(inputCls, 'mono')} value={buildRef} onChange={(e) => setBuildRef(e.target.value)} placeholder="b88acfb5" />}</Field>
          <Field label="Tags (comma separated)">{(id) => <input id={id} className={inputCls} value={tags} onChange={(e) => setTags(e.target.value)} />}</Field>
        </div>
        {err && <div role="alert" className="text-[12.5px] text-err">{err}</div>}
      </div>
    </Modal>
  );
}
