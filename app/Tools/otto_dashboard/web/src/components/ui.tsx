import { forwardRef, createContext, useCallback, useContext, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tooltip from '@radix-ui/react-tooltip';
import * as Switch from '@radix-ui/react-switch';
import { AlertTriangle, CheckCircle2, CircleDashed, Info, OctagonAlert, X, Loader2, Eye, Sparkles, PenLine, XCircle, CircleSlash, HardDriveDownload, Plug, Clock, ArrowUpRight } from 'lucide-react';
import { fmtDateTime, relTime, utcTitle } from '../lib/format';

export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

// Positivus-style primitives: Space Grotesk, ink (#191A23) outlines with a hard offset shadow, lime (#B9FF66)
// highlights, generous radii (14px controls, 32-45px cards). Tokens live in styles.css.

// ---------------------------------------------------------------- buttons
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: BtnVariant; size?: 'sm' | 'md'; icon?: ReactNode; loading?: boolean; disabledReason?: string | null }

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = 'secondary', size = 'md', icon, loading, disabledReason, className, children, disabled, ...rest }, ref) {
  const reasonId = useId();
  const isDisabled = disabled || !!disabledReason || loading;
  const styles: Record<BtnVariant, string> = {
    primary: 'mc-btn-lift bg-fg text-bg border border-fg font-medium',
    secondary: 'mc-btn-lift bg-bg text-fg border border-fg',
    ghost: 'bg-transparent text-fg border border-transparent hover:bg-surface',
    subtle: 'mc-btn-lift bg-lime text-ink border border-ink font-medium',
    danger: 'mc-btn-lift bg-err-soft text-err border border-err',
  };
  const btn = (
    <button
      ref={ref}
      type="button"
      aria-describedby={disabledReason ? reasonId : undefined}
      aria-disabled={isDisabled || undefined}
      disabled={isDisabled}
      className={cx('mc-btn inline-flex items-center justify-center gap-2 rounded-md whitespace-nowrap select-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-8 px-3.5 text-[13px]' : 'h-10 px-5 text-[14px]', styles[variant], className)}
      {...rest}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : icon}
      {children}
      {disabledReason && <span id={reasonId} className="sr-only">Unavailable: {disabledReason}</span>}
    </button>
  );
  return disabledReason ? <Tip label={`Unavailable: ${disabledReason}`}><span tabIndex={0} className="inline-flex">{btn}</span></Tip> : btn;
});

export function IconButton({ label, icon, onClick, active, className, size = 'md', disabledReason }: { label: string; icon: ReactNode; onClick?: () => void; active?: boolean; className?: string; size?: 'sm' | 'md'; disabledReason?: string }) {
  return (
    <Tip label={disabledReason ? `${label} — unavailable: ${disabledReason}` : label}>
      <button type="button" aria-label={label} aria-pressed={active} onClick={onClick} disabled={!!disabledReason}
        className={cx('mc-btn inline-flex items-center justify-center rounded-full cursor-pointer text-fg hover:bg-lime hover:text-ink disabled:opacity-40 disabled:cursor-not-allowed', size === 'sm' ? 'size-8' : 'size-10', active && 'bg-lime text-ink', className)}>
        {icon}
      </button>
    </Tip>
  );
}

/** The Positivus "Learn more" affordance: an ink disc with a lime arrow that turns on hover. */
export function ArrowDisc({ tone = 'ink', className }: { tone?: 'ink' | 'lime' | 'light'; className?: string }) {
  return <span aria-hidden className={cx('mc-disc', `mc-disc-${tone}`, className)}><ArrowUpRight className="size-5" strokeWidth={2.2} /></span>;
}

export function Tip({ label, children, side = 'top' }: { label: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tooltip.Root delayDuration={350}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side={side} sideOffset={8} className="z-[80] max-w-xs rounded-sm bg-fg px-2.5 py-1.5 text-[12.5px] text-bg animate-pop">
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// ---------------------------------------------------------------- badges (never colour alone: always icon or text)
type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'err' | 'crit' | 'info' | 'notice' | 'amber' | 'magenta';
const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-fg', accent: 'bg-lime text-ink', ok: 'bg-ok-soft text-ok', warn: 'bg-warn-soft text-warn', err: 'bg-err-soft text-err',
  crit: 'bg-crit-soft text-crit', info: 'bg-info-soft text-info', notice: 'bg-notice-soft text-notice', amber: 'bg-warn-soft text-amber', magenta: 'bg-crit-soft text-magenta',
};
export function Badge({ tone = 'neutral', children, className, icon, title }: { tone?: Tone; children: ReactNode; className?: string; icon?: ReactNode; title?: string }) {
  return <span title={title} className={cx('mc-tag', TONES[tone], className)}>{icon}{children}</span>;
}

export function sevTone(s: string | null | undefined): Tone {
  return ({ critical: 'crit', error: 'err', warning: 'warn', notice: 'notice', info: 'info', debug: 'neutral' } as Record<string, Tone>)[s ?? ''] ?? 'neutral';
}
export function SevBadge({ severity }: { severity: string }) {
  const icon = { critical: <OctagonAlert className="size-3" aria-hidden />, error: <XCircle className="size-3" aria-hidden />, warning: <AlertTriangle className="size-3" aria-hidden />, notice: <Info className="size-3" aria-hidden />, info: <Info className="size-3" aria-hidden /> }[severity];
  return <Badge tone={sevTone(severity)} icon={icon}>{severity}</Badge>;
}
export function ProvBadge({ p, confidence }: { p: string; confidence?: number }) {
  const map: Record<string, { tone: Tone; icon: ReactNode; tip: string }> = {
    OBSERVED: { tone: 'ok', icon: <Eye className="size-3" aria-hidden />, tip: 'Read directly from the source' },
    INFERRED: { tone: 'amber', icon: <Sparkles className="size-3" aria-hidden />, tip: 'Derived by Mission Control - see the basis' },
    MANUAL: { tone: 'accent', icon: <PenLine className="size-3" aria-hidden />, tip: 'Entered by the DIRECTOR' },
  };
  const m = map[p] ?? map.OBSERVED;
  return <Tip label={`${m.tip}${confidence !== undefined && confidence < 1 ? ` · confidence ${Math.round(confidence * 100)}%` : ''}`}><span><Badge tone={m.tone} icon={m.icon}>{p}</Badge></span></Tip>;
}
export function StateBadge({ state }: { state: string }) {
  const m: Record<string, { tone: Tone; icon: ReactNode; label: string }> = {
    connected: { tone: 'ok', icon: <CheckCircle2 className="size-3" aria-hidden />, label: 'connected' },
    disconnected: { tone: 'neutral', icon: <Plug className="size-3" aria-hidden />, label: 'disconnected' },
    stale: { tone: 'warn', icon: <Clock className="size-3" aria-hidden />, label: 'stale' },
    unmounted: { tone: 'warn', icon: <HardDriveDownload className="size-3" aria-hidden />, label: 'unmounted' },
    unsupported: { tone: 'neutral', icon: <CircleSlash className="size-3" aria-hidden />, label: 'unsupported' },
    permission_denied: { tone: 'err', icon: <CircleSlash className="size-3" aria-hidden />, label: 'permission denied' },
    error: { tone: 'err', icon: <XCircle className="size-3" aria-hidden />, label: 'error' },
    starting: { tone: 'info', icon: <Loader2 className="size-3 animate-spin" aria-hidden />, label: 'starting' },
    disabled: { tone: 'neutral', icon: <CircleDashed className="size-3" aria-hidden />, label: 'paused' },
  };
  const x = m[state] ?? { tone: 'neutral' as Tone, icon: <CircleDashed className="size-3" aria-hidden />, label: state };
  return <Badge tone={x.tone} icon={x.icon}>{x.label}</Badge>;
}
export function Verdict({ v, passed, failed }: { v: string | null; passed?: number | null; failed?: number | null }) {
  if (!v) return <Badge tone="neutral">no verdict</Badge>;
  const green = v === 'GREEN';
  return <Badge tone={green ? 'accent' : 'err'} icon={green ? <CheckCircle2 className="size-3" aria-hidden /> : <XCircle className="size-3" aria-hidden />}>{v}{passed !== undefined && passed !== null ? ` ${passed}/${(passed ?? 0) + (failed ?? 0)}` : ''}</Badge>;
}

// ---------------------------------------------------------------- layout
/** A card: grey ground, ink outline, hard offset shadow, big radius; the title sits on a lime highlight. */
export function Panel({ title, actions, children, className, bodyClass, id, subtitle }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; id?: string; subtitle?: ReactNode }) {
  const hid = useId();
  return (
    <section id={id} aria-labelledby={title ? hid : undefined} className={cx('panel flex flex-col min-w-0', className)}>
      {(title || actions) && (
        <header className="mc-panel-head">
          <div className="min-w-0 flex-1">
            <h2 id={hid} className="panel-title">{title}</h2>
            {subtitle && <div className="mc-panel-sub">{subtitle}</div>}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </header>
      )}
      <div className={cx('min-w-0', bodyClass ?? 'px-6 pb-6 pt-1')}>{children}</div>
    </section>
  );
}

/** Positivus section header: the title on a lime highlight, a short description beside it (clamped; hover or focus reveals the rest). */
export function PageHeader({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mc-pagehead">
      <h1><span className="mc-hl">{title}</span></h1>
      {subtitle && <p className="mc-pagehead-sub" tabIndex={0}>{subtitle}</p>}
      {actions && <div className="mc-pagehead-actions">{actions}</div>}
      {children}
    </header>
  );
}

export function Skeleton({ lines = 3, className }: { lines?: number; className?: string }) {
  return <div className={cx('space-y-3', className)} aria-busy="true" aria-label="Loading">{Array.from({ length: lines }, (_, i) => <div key={i} className="skeleton h-4" style={{ width: `${92 - ((i * 17) % 40)}%` }} />)}</div>;
}

export function EmptyState({ title, detail, steps, action }: { icon?: ReactNode; title: string; detail?: ReactNode; steps?: string[]; action?: ReactNode }) {
  return (
    <div className="mc-empty">
      <div className="mc-empty-title">{title}</div>
      {detail && <div className="text-[14px] text-muted max-w-[60ch]">{detail}</div>}
      {steps && steps.length > 0 && (
        <ol className="text-left text-[14px] text-muted list-decimal pl-5 mt-2 space-y-1 max-w-[60ch]">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
      )}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-[20px] border border-err bg-err-soft p-4 text-[14px]">
      <XCircle className="size-5 text-err mt-0.5 shrink-0" aria-hidden />
      <div className="flex-1 min-w-0"><div className="font-medium text-err">Could not load</div><div className="text-muted break-words">{error.message}</div></div>
      {retry && <Button size="sm" onClick={retry}>Retry</Button>}
    </div>
  );
}

export function Time({ iso, rel, seconds, className }: { iso: string | null | undefined; rel?: boolean; seconds?: boolean; className?: string }) {
  if (!iso) return <span className={cx('text-subtle', className)}>—</span>;
  return <time dateTime={iso} title={utcTitle(iso)} className={cx('tnum whitespace-nowrap', className)}>{rel ? relTime(iso) : fmtDateTime(iso, { seconds })}</time>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex items-center h-5 min-w-5 justify-center rounded-[6px] border border-current px-1.5 text-[10.5px] font-medium mono">{children}</kbd>;
}

export function Stat({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; icon?: ReactNode }) {
  const color = tone ? { ok: 'text-ok', warn: 'text-warn', err: 'text-err', crit: 'text-crit', accent: 'text-fg', info: 'text-info', notice: 'text-notice', amber: 'text-amber', magenta: 'text-magenta', neutral: 'text-fg' }[tone] : 'text-fg';
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[13px] text-muted">{icon}{label}</div>
      <div className={cx('text-[36px] font-medium tnum leading-none tracking-[-0.02em] mt-2', color)}>{value}</div>
      {sub && <div className="text-[13px] text-muted mt-1">{sub}</div>}
    </div>
  );
}

export function Progress({ value, max, label, tone = 'accent' }: { value: number; max: number; label: string; tone?: 'accent' | 'ok' | 'warn' }) {
  const pct = max ? Math.round((value / max) * 100) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-valuetext={`${value} of ${max}`} className="h-3 w-full rounded-full bg-bg border border-fg overflow-hidden">
      <div className={cx('h-full rounded-full mc-grow', tone === 'ok' ? 'bg-ok' : tone === 'warn' ? 'bg-warn' : 'bg-lime')} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Segmented control: a dark pill slides under the chosen option (measured, not re-rendered). */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ value: T; label: ReactNode }>; onChange: (v: T) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const b = el.querySelector<HTMLElement>('[aria-checked="true"]');
      if (!b) return;
      el.style.setProperty('--seg-x', `${b.offsetLeft}px`);
      el.style.setProperty('--seg-w', `${b.offsetWidth}px`);
    };
    place();
    const raf = requestAnimationFrame(() => { el.dataset.ready = ''; });
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  });
  return (
    <div ref={ref} role="radiogroup" aria-label={label} className="mc-seg">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          onKeyDown={(e) => { const i = options.findIndex((x) => x.value === value); if (e.key === 'ArrowRight') onChange(options[(i + 1) % options.length].value); if (e.key === 'ArrowLeft') onChange(options[(i - 1 + options.length) % options.length].value); }}
          className={cx('mc-seg-opt', value === o.value && 'is-on')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description, disabledReason }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabledReason?: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3 py-2.5">
      <div className="flex-1 min-w-0">
        <label htmlFor={id} className="text-[14px] font-medium cursor-pointer">{label}</label>
        {description && <div className="text-[13px] text-muted">{description}</div>}
        {disabledReason && <div className="text-[13px] text-warn">Unavailable: {disabledReason}</div>}
      </div>
      <Switch.Root id={id} checked={checked} onCheckedChange={onChange} disabled={!!disabledReason} className="mc-switch">
        <Switch.Thumb className="mc-switch-thumb" />
      </Switch.Root>
    </div>
  );
}

export function Field({ label, hint, children, error }: { label: string; hint?: string; children: (id: string) => ReactNode; error?: string | null }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-[13px] font-medium text-fg">{label}</label>
      {children(id)}
      {hint && !error && <div className="text-[12px] text-muted">{hint}</div>}
      {error && <div className="text-[12px] text-err" role="alert">{error}</div>}
    </div>
  );
}
export const inputCls = 'w-full h-10 rounded-[14px] bg-bg border border-fg px-4 text-[14px] text-fg placeholder:text-subtle transition-base focus:outline-none focus:shadow-[0_3px_0_var(--card-edge)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus)]';
export const textareaCls = 'w-full rounded-[14px] bg-bg border border-fg px-4 py-3 text-[14px] text-fg placeholder:text-subtle transition-base focus:outline-none focus:shadow-[0_3px_0_var(--card-edge)] leading-relaxed';

// ---------------------------------------------------------------- dialogs
export function Modal({ open, onOpenChange, title, description, children, footer, wide }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="mc-overlay fixed inset-0 z-[60] bg-ink/45" />
        <Dialog.Content className={cx('mc-modal fixed z-[61] left-1/2 top-[8vh] -translate-x-1/2 w-[calc(100vw-24px)] max-h-[84vh] flex flex-col bg-bg border border-fg rounded-[32px] focus:outline-none overflow-hidden', wide ? 'max-w-4xl' : 'max-w-xl')}>
          <div className="flex items-start gap-3 px-7 pt-6 pb-4">
            <div className="flex-1 min-w-0">
              <Dialog.Title className="mc-dialog-title"><span className="mc-hl">{title}</span></Dialog.Title>
              {description ? <Dialog.Description className="text-[14px] text-muted mt-2">{description}</Dialog.Description> : <Dialog.Description className="sr-only">{title}</Dialog.Description>}
            </div>
            <Dialog.Close asChild><IconButton label="Close" icon={<X className="size-4" />} size="sm" /></Dialog.Close>
          </div>
          <div className="px-7 pb-5 overflow-y-auto scroll-thin">{children}</div>
          {footer && <div className="flex items-center justify-end gap-2 px-7 py-4 border-t border-line">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Drawer({ open, onOpenChange, title, children, width = 'max-w-xl' }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; children: ReactNode; width?: string }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <Dialog.Portal>
        <Dialog.Content onInteractOutside={(e) => e.preventDefault()} className={cx('mc-drawer fixed z-[50] right-0 top-0 bottom-0 w-full flex flex-col bg-bg border-l border-fg rounded-l-[32px] overflow-hidden focus:outline-none', width)}>
          <div className="flex items-center gap-3 px-6 h-16 border-b border-line shrink-0">
            <Dialog.Title className="text-[17px] font-medium flex-1 truncate">{title}</Dialog.Title>
            <Dialog.Description className="sr-only">Details inspector</Dialog.Description>
            <Dialog.Close asChild><IconButton label="Close inspector (Esc)" icon={<X className="size-4" />} size="sm" /></Dialog.Close>
          </div>
          <div className="flex-1 overflow-y-auto scroll-thin">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ---------------------------------------------------------------- toasts (aria-live)
interface ToastItem { id: number; tone: 'ok' | 'err' | 'info'; text: string }
const ToastCtx = createContext<(t: Omit<ToastItem, 'id'>) => void>(() => {});
export function useToast() { return useContext(ToastCtx); }
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((t: Omit<ToastItem, 'id'>) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), t.tone === 'err' ? 9000 : 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" role="status" className="fixed z-[90] bottom-5 right-5 flex flex-col gap-3 max-w-sm">
        {items.map((t) => (
          <div key={t.id} className={cx('mc-toast flex items-start gap-2.5 rounded-[20px] border border-fg px-4 py-3 text-[14px]', t.tone === 'err' ? 'bg-err-soft' : t.tone === 'ok' ? 'bg-lime text-ink' : 'bg-bg')}>
            {t.tone === 'err' ? <XCircle className="size-4 text-err mt-0.5 shrink-0" aria-hidden /> : t.tone === 'ok' ? <CheckCircle2 className="size-4 mt-0.5 shrink-0" aria-hidden /> : <Info className="size-4 mt-0.5 shrink-0" aria-hidden />}
            <span className="break-words">{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------------------------------------------------------------- diff & safe html
export function DiffView({ text, maxLines = 4000 }: { text: string; maxLines?: number }) {
  const lines = text.split('\n');
  return (
    <div className="rounded-[20px] border border-fg bg-bg overflow-auto scroll-thin max-h-[60vh]" role="region" aria-label="Diff" tabIndex={0}>
      <div className="min-w-max py-2">
        {lines.slice(0, maxLines).map((l, i) => (
          <div key={i} className={cx('diff-line', l.startsWith('+') && !l.startsWith('+++') ? 'diff-add' : l.startsWith('-') && !l.startsWith('---') ? 'diff-del' : l.startsWith('@@') ? 'diff-hunk' : l.startsWith('diff ') || l.startsWith('index ') ? 'text-subtle' : '')}>
            <span className="sr-only">{l.startsWith('+') ? 'added: ' : l.startsWith('-') ? 'removed: ' : ''}</span>{l || ' '}
          </div>
        ))}
        {lines.length > maxLines && <div className="diff-line text-subtle">… {lines.length - maxLines} more lines</div>}
      </div>
    </div>
  );
}

/** Only for HTML rendered by the server with markdown-it `html: false` (raw HTML in docs is escaped there). */
export function ServerMarkdown({ html, className }: { html: string; className?: string }) {
  return <div className={cx('prose-project', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Highlight [[match]] markers from FTS snippets without injecting HTML. */
export function Snippet({ text }: { text: string }) {
  const parts = text.split(/(\[\[.*?\]\])/g);
  return <>{parts.map((p, i) => p.startsWith('[[') ? <mark key={i} className="bg-lime text-ink rounded-[4px] px-0.5">{p.slice(2, -2)}</mark> : <span key={i}>{p}</span>)}</>;
}
