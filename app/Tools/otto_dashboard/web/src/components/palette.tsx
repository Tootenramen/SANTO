import { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import * as Dialog from '@radix-ui/react-dialog';
import { Search, CornerDownLeft, PenLine, Moon, Rows3, ArrowRight } from 'lucide-react';
import { api } from '../lib/api';
import { navigate } from '../lib/hooks';
import { NAV } from '../nav';
import { Badge, Snippet, Kbd } from './ui';

interface Result { kind: string; ref: string; title: string; at: string | null; snippet: string; link: string; archive?: boolean }

export function CommandPalette({ open, onOpenChange, onCapture, onToggleTheme, onToggleDensity }: { open: boolean; onOpenChange: (v: boolean) => void; onCapture: () => void; onToggleTheme: () => void; onToggleDensity: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [total, setTotal] = useState(0);
  useEffect(() => { if (!open) setQ(''); }, [open]);
  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); setTotal(0); return; }
    const t = setTimeout(() => {
      api.get<{ results: Result[]; total: number }>(`/api/search?q=${encodeURIComponent(q)}&limit=30`).then((r) => { setResults(r.results); setTotal(r.total); }).catch(() => setResults([]));
    }, 160);
    return () => clearTimeout(t);
  }, [q]);
  const go = (to: string) => { onOpenChange(false); navigate(to); };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-black/45 mc-fade-up" />
        <Dialog.Content className="fixed z-[71] left-1/2 top-[12vh] -translate-x-1/2 w-[calc(100vw-24px)] max-w-2xl rounded-xl glass border border-line-strong shadow-float animate-pop overflow-hidden">
          <Dialog.Title className="sr-only">Command palette and search</Dialog.Title>
          <Dialog.Description className="sr-only">Search everything or jump to a view</Dialog.Description>
          <Command shouldFilter={false} label="Command palette" className="flex flex-col">
            <div className="flex items-center gap-2 px-4 h-12 border-b hairline">
              <Search className="size-4 text-subtle" aria-hidden />
              <Command.Input value={q} onValueChange={setQ} placeholder="Search journal, backlog, commits, sessions, decisions, logs, docs… or jump to a view" className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-subtle" />
              <Kbd>Esc</Kbd>
            </div>
            <Command.List className="max-h-[56vh] overflow-y-auto scroll-thin p-2">
              <Command.Empty className="px-3 py-6 text-center text-[13px] text-muted">{q.length < 2 ? 'Type to search.' : 'No matches in the index.'}</Command.Empty>
              {results.length > 0 && (
                <Command.Group heading={`Results (${total})`} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-subtle">
                  {results.map((r) => (
                    <Command.Item key={`${r.kind}:${r.ref}`} value={`${r.kind}:${r.ref}`} onSelect={() => go(r.link)} className="flex items-start gap-2 rounded-md px-2 py-2 cursor-pointer data-[selected=true]:bg-accent-soft">
                      <Badge className="mt-0.5 shrink-0">{r.kind}</Badge>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] truncate">{r.title}{r.archive && <Badge tone="amber" className="ml-2">archive</Badge>}</div>
                        <div className="text-[12px] text-muted line-clamp-2"><Snippet text={r.snippet} /></div>
                      </div>
                      <CornerDownLeft className="size-3.5 text-subtle mt-1" aria-hidden />
                    </Command.Item>
                  ))}
                  {total > results.length && <Command.Item value="all-results" onSelect={() => go(`#/search?q=${encodeURIComponent(q)}`)} className="flex items-center gap-2 rounded-md px-2 py-2 cursor-pointer data-[selected=true]:bg-accent-soft text-[13px] text-accent"><ArrowRight className="size-3.5" />All {total} results</Command.Item>}
                </Command.Group>
              )}
              <Command.Group heading="Go to" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-subtle">
                {NAV.filter((n) => !q || n.label.toLowerCase().includes(q.toLowerCase())).map((n) => (
                  <Command.Item key={n.id} value={`nav:${n.id}`} onSelect={() => go(`#/${n.id}`)} className="flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer data-[selected=true]:bg-accent-soft text-[13px]">
                    <span className="text-muted">{n.icon}</span>{n.label}{n.key && <span className="ml-auto"><Kbd>g {n.key}</Kbd></span>}
                  </Command.Item>
                ))}
              </Command.Group>
              <Command.Group heading="Actions" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-subtle">
                <Command.Item value="act:capture" onSelect={() => { onOpenChange(false); onCapture(); }} className="flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer data-[selected=true]:bg-accent-soft text-[13px]"><PenLine className="size-4 text-muted" />Quick capture<span className="ml-auto"><Kbd>Ctrl J</Kbd></span></Command.Item>
                <Command.Item value="act:theme" onSelect={() => { onToggleTheme(); }} className="flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer data-[selected=true]:bg-accent-soft text-[13px]"><Moon className="size-4 text-muted" />Cycle theme (dark / light / system)</Command.Item>
                <Command.Item value="act:density" onSelect={() => { onToggleDensity(); }} className="flex items-center gap-2 rounded-md px-2 py-1.5 cursor-pointer data-[selected=true]:bg-accent-soft text-[13px]"><Rows3 className="size-4 text-muted" />Toggle density</Command.Item>
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
