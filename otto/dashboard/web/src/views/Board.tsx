import { useEffect, useMemo, useState } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, useDroppable, useDraggable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { CheckSquare, Square, Gavel, Lock, GitCommit, Undo2, Plus, Filter, ScrollText, ShieldAlert, Save, History, Ban, Eye } from 'lucide-react';
import { api } from '../lib/api';
import { useApi, useRoute, setParam } from '../lib/hooks';
import { Badge, Button, Drawer, EmptyState, ErrorState, Field, PageHeader, Segmented, Skeleton, Time, inputCls, textareaCls, cx, useToast, Tip } from '../components/ui';
import { ActionDialog, type ActionRequest } from '../components/actions';

interface Card {
  key: string; section: string; sectionTitle: string; sectionKind: string; ord: number; checked: boolean; title: string; text: string; cd: boolean; cdOpen: boolean; cdAnsweredOn: string | null; proof: string | null;
  evidence: string[]; dates: string[]; line: number; lineEnd: number; next: string | null; blocked: string | null; tickedSeenAt: string | null; derivedColumn: string; derivedBasis: string; column: string; columnIsAppOnly: boolean;
  labels: string[]; notes: string; owner: string | null; ownerIsAppOnly: boolean; deps: string[]; claims: Array<{ path: string | null; holder: string | null; overlap: string[] }>; commits: Array<{ hash: string; subject: string; method: string }>;
}
interface BoardData { sections: Array<{ key: string; kind: string; title: string; status_note: string | null; proof_line: string | null; ord: number }>; items: Card[]; columns: Array<{ id: string; title: string; ord: number; custom: number }>; filters: Array<{ id: string; name: string; query_json: string }>; note: string }

export default function Board() {
  const route = useRoute();
  const { data, error, loading, reload, setData } = useApi<BoardData>('/api/board', { refreshOn: ['board', 'lock'], debounceMs: 800 });
  const [lanes, setLanes] = useState<'section' | 'none'>('section');
  const [q, setQ] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [owner, setOwner] = useState('');
  const [dragging, setDragging] = useState<Card | null>(null);
  const [action, setAction] = useState<ActionRequest | null>(null);
  const [newCol, setNewCol] = useState('');
  const toast = useToast();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const focus = route.params.get('item');

  const items = useMemo(() => (data?.items ?? []).filter((c) => (!onlyOpen || !c.checked || c.section !== 'DONE') && (!q || `${c.title} ${c.text}`.toLowerCase().includes(q.toLowerCase())) && (!owner || c.owner === owner)), [data, q, onlyOpen, owner]);
  const owners = useMemo(() => [...new Set((data?.items ?? []).map((c) => c.owner).filter(Boolean))] as string[], [data]);

  const move = async (card: Card, column: string) => {
    if (card.column === column) return;
    const appOnly = column !== card.derivedColumn;
    setData((d) => d && { ...d, items: d.items.map((x) => (x.key === card.key ? { ...x, column, columnIsAppOnly: appOnly } : x)) });
    try {
      await api.patch(`/api/board/cards/${encodeURIComponent(card.key)}`, { column: appOnly ? column : null });
      toast({ tone: 'info', text: column === 'done' && !card.checked ? 'Moved to Done in Mission Control only. BACKLOG.md still says [ ] — tick it with a proof line to make it real.' : `Moved (app-only). Undo is available.` });
    } catch (e) { toast({ tone: 'err', text: (e as Error).message }); reload(); }
  };
  const onDragEnd = (e: DragEndEvent) => { setDragging(null); const card = data?.items.find((c) => c.key === e.active.id); if (card && e.over) void move(card, String(e.over.id).split('|')[0]); };
  const undo = async () => { try { await api.post('/api/board/undo', {}); toast({ tone: 'ok', text: 'Undone' }); reload(); } catch (e) { toast({ tone: 'err', text: (e as Error).message }); } };

  if (error) return <ErrorState error={error} retry={reload} />;
  if (loading || !data) return <Skeleton lines={12} />;
  const cols = data.columns;
  const laneList = lanes === 'section' ? data.sections.filter((s) => items.some((c) => c.section === s.key)) : [{ key: '*', kind: 'all', title: 'All items', status_note: null, proof_line: null, ord: 0 }];
  const focused = data.items.find((c) => c.key === focus) ?? null;

  return (
    <div>
      <PageHeader title="Board" subtitle={<>Generated from <span className="mono">BACKLOG.md</span> ({data.items.length} items). {data.note}</>}
        actions={<>
          <Segmented label="Swimlanes" value={lanes} onChange={setLanes} options={[{ value: 'section', label: 'M1–M5 · P0–P3' }, { value: 'none', label: 'No lanes' }]} />
          <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} onClick={undo}>Undo</Button>
        </>} />
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Filter className="size-3.5 text-subtle" aria-hidden />
        <input aria-label="Filter cards" className={cx(inputCls, 'max-w-xs')} placeholder="Filter cards…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Owner" className={cx(inputCls, 'max-w-[160px]')} value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Any owner</option>{owners.map((o) => <option key={o}>{o}</option>)}</select>
        <label className="flex items-center gap-1.5 text-[12.5px] text-muted cursor-pointer"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />Hide the Done section</label>
        <SavedFilters filters={data.filters} current={{ q, owner, onlyOpen }} apply={(f) => { setQ(String(f.q ?? '')); setOwner(String(f.owner ?? '')); setOnlyOpen(f.onlyOpen !== false); }} onChanged={reload} />
        <form className="flex items-center gap-1 ml-auto" onSubmit={async (e) => { e.preventDefault(); if (!newCol.trim()) return; await api.post('/api/board/columns', { title: newCol.trim() }); setNewCol(''); reload(); }}>
          <input aria-label="New custom column" className={cx(inputCls, 'w-40')} placeholder="Custom column" value={newCol} onChange={(e) => setNewCol(e.target.value)} />
          <Button size="sm" type="submit" icon={<Plus className="size-3.5" />} disabledReason={!newCol.trim() ? 'name it' : null}>Add</Button>
        </form>
      </div>
      <p className="text-[11.5px] text-subtle mb-3">Drag a card, or focus it and use the "Move to" menu (keyboard). Column placement is derived from the file (ticked, [DIRECTOR], "blocked on", active checkouts) unless you override it — overrides are marked app-only.</p>

      <DndContext sensors={sensors} onDragStart={(e) => setDragging(data.items.find((c) => c.key === e.active.id) ?? null)} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <div className="overflow-x-auto scroll-thin pb-3" role="region" aria-label="Kanban board" tabIndex={0}>
          <div className="min-w-max">
            <div className="grid gap-2 sticky top-0 z-10" style={{ gridTemplateColumns: `160px repeat(${cols.length}, 264px)` }}>
              <div />
              {cols.map((c) => <div key={c.id} className="px-2 py-1.5 text-[12px] font-semibold text-muted flex items-center gap-1.5">{c.title}<Badge>{items.filter((x) => x.column === c.id).length}</Badge>{!!c.custom && <button type="button" className="text-subtle hover:text-err text-[11px] ml-auto cursor-pointer" aria-label={`Remove column ${c.title}`} onClick={async () => { await api.del(`/api/board/columns/${c.id}`); reload(); }}>remove</button>}</div>)}
            </div>
            {laneList.map((lane) => (
              <div key={lane.key} className="grid gap-2 mb-2" style={{ gridTemplateColumns: `160px repeat(${cols.length}, 264px)` }}>
                <div className="py-2 pr-2">
                  <div className="flex items-center gap-1.5"><Badge tone={lane.kind === 'milestone' ? 'accent' : lane.kind === 'band' ? 'neutral' : 'ok'} className="mono">{lane.key}</Badge></div>
                  <div className="text-[12px] text-muted mt-1 leading-snug">{lane.title}</div>
                  {lane.status_note && <div className="text-[11px] text-subtle mt-0.5">{lane.status_note}</div>}
                </div>
                {cols.map((col) => (
                  <Column key={col.id} id={`${col.id}|${lane.key}`} label={`${lane.key} ${col.title}`}>
                    {items.filter((c) => c.column === col.id && (lane.key === '*' || c.section === lane.key)).map((c) => (
                      <CardView key={c.key} card={c} columns={cols} onMove={move} onOpen={() => setParam('item', c.key)} focused={focus === c.key} />
                    ))}
                  </Column>
                ))}
              </div>
            ))}
          </div>
        </div>
        <DragOverlay>{dragging && <div className="w-[256px] rotate-1"><CardFace card={dragging} /></div>}</DragOverlay>
      </DndContext>

      <Drawer open={!!focused} onOpenChange={(v) => !v && setParam('item', null)} title={focused ? `${focused.section} · ${focused.title}` : ''} width="max-w-2xl">
        {focused && <CardDetail card={focused} columns={cols} onChanged={reload} onWriteBack={setAction} />}
      </Drawer>
      <ActionDialog request={action} onClose={() => setAction(null)} onDone={() => reload()} />
    </div>
  );
}

function Column({ id, children, label }: { id: string; children: React.ReactNode; label: string }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return <div ref={setNodeRef} role="group" aria-label={label} className={cx('min-h-[64px] px-1.5 py-1.5 space-y-1.5 border-l transition-base', isOver ? 'bg-accent-soft border-accent' : 'border-line')}>{children}</div>;
}

function CardFace({ card }: { card: Card }) {
  return (
    <div className={cx('bg-surface border-t p-2.5 text-left transition-base hover:bg-surface-2', card.cdOpen ? 'cd-glow border-accent' : 'border-line-strong')}>
      <div className="flex items-start gap-1.5">
        {card.checked ? <CheckSquare className="size-3.5 text-ok shrink-0 mt-0.5" aria-label="ticked in BACKLOG.md" /> : <Square className="size-3.5 text-subtle shrink-0 mt-0.5" aria-label="not ticked" />}
        <span className="text-[12.5px] font-medium leading-snug line-clamp-3">{card.title}</span>
      </div>
      <div className="flex flex-wrap gap-1 mt-1.5">
        {card.cdOpen && <Badge tone="amber" icon={<Gavel className="size-3" />}>needs DIRECTOR</Badge>}
        {card.blocked && <Badge tone="warn" icon={<Ban className="size-3" />}>blocked</Badge>}
        {card.columnIsAppOnly && <Badge tone="accent">app-only move</Badge>}
        {card.claims.length > 0 && <Badge tone="info" icon={<Lock className="size-3" />}>{card.claims[0].holder}</Badge>}
        {card.commits.length > 0 && <Badge icon={<GitCommit className="size-3" />}>{card.commits.length}</Badge>}
        {card.proof && <Badge tone="ok" icon={<Eye className="size-3" />}>proof</Badge>}
        {card.owner && <Badge>{card.owner}{card.ownerIsAppOnly ? '' : '?'}</Badge>}
        {card.labels.map((l) => <Badge key={l} tone="notice">{l}</Badge>)}
      </div>
    </div>
  );
}

function CardView({ card, columns, onMove, onOpen, focused }: { card: Card; columns: BoardData['columns']; onMove: (c: Card, col: string) => void; onOpen: () => void; focused: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.key });
  return (
    <div ref={setNodeRef} className={cx('group relative', isDragging && 'opacity-30', focused && 'ring-2 ring-accent rounded-lg')}>
      <button type="button" {...listeners} {...attributes} onClick={onOpen} aria-label={`${card.title}. ${card.checked ? 'Ticked' : 'Not ticked'}. Column ${card.column}. Press Enter to open.`} className="block w-full text-left cursor-grab active:cursor-grabbing rounded-lg">
        <CardFace card={card} />
      </button>
      <select aria-label={`Move ${card.title} to column`} value={card.column} onChange={(e) => onMove(card, e.target.value)} className="absolute right-1 bottom-1 opacity-0 group-hover:opacity-100 focus:opacity-100 h-6 text-[11px] rounded bg-surface-3 border border-line cursor-pointer">
        {columns.map((c) => <option key={c.id} value={c.id}>Move to: {c.title}</option>)}
      </select>
    </div>
  );
}

function CardDetail({ card, columns, onChanged, onWriteBack }: { card: Card; columns: BoardData['columns']; onChanged: () => void; onWriteBack: (a: ActionRequest) => void }) {
  const [notes, setNotes] = useState(card.notes);
  const [labels, setLabels] = useState(card.labels.join(', '));
  const [owner, setOwner] = useState(card.owner ?? '');
  const [proof, setProof] = useState('');
  const [note, setNote] = useState('');
  const toast = useToast();
  const hist = useApi<{ history: Array<{ id: number; at: string; field: string; old_value: string | null; new_value: string | null; undone: number }> }>(`/api/board/history?key=${encodeURIComponent(card.key)}`, { refreshOn: ['board'] });
  useEffect(() => { setNotes(card.notes); setLabels(card.labels.join(', ')); setOwner(card.owner ?? ''); }, [card.key]);
  const saveMeta = async () => { await api.patch(`/api/board/cards/${encodeURIComponent(card.key)}`, { notes, labels: labels.split(',').map((x) => x.trim()).filter(Boolean), owner: owner || null }); toast({ tone: 'ok', text: 'Saved (app-only)' }); onChanged(); };
  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {card.checked ? <Badge tone="ok" icon={<CheckSquare className="size-3" />}>ticked in BACKLOG.md</Badge> : <Badge icon={<Square className="size-3" />}>not ticked</Badge>}
        {card.cdOpen && <Badge tone="amber" icon={<Gavel className="size-3" />}>open [DIRECTOR]</Badge>}
        {card.cdAnsweredOn && <Badge tone="ok">[DIRECTOR] answered {card.cdAnsweredOn}</Badge>}
        <Badge className="mono" icon={<ScrollText className="size-3" />}>BACKLOG.md:{card.line}–{card.lineEnd}</Badge>
        <Badge>{columns.find((c) => c.id === card.column)?.title}{card.columnIsAppOnly ? ' (app-only)' : ''}</Badge>
      </div>
      <div className="text-[11.5px] text-subtle">Column basis: {card.derivedBasis}</div>
      {card.next && <div className="rounded-lg border border-accent/30 bg-accent-soft p-3 text-[13px]"><span className="font-medium">Next (from the item text):</span> {card.next}</div>}
      {card.blocked && <div className="rounded-lg border border-warn/30 bg-warn-soft p-3 text-[13px]"><span className="font-medium">Dependency:</span> {card.blocked}</div>}
      <section><h3 className="panel-title mb-1">From BACKLOG.md (verbatim)</h3><pre className="whitespace-pre-wrap text-[12.5px] leading-relaxed mono bg-bg-elev border hairline rounded-lg p-3 max-h-80 overflow-auto scroll-thin">{card.text}</pre></section>
      {card.proof && <section><h3 className="panel-title mb-1">Proof line</h3><p className="text-[13px]">{card.proof}</p></section>}
      {card.evidence.length > 0 && <section><h3 className="panel-title mb-1">Evidence named in the item</h3><ul className="text-[12.5px] mono space-y-0.5">{card.evidence.map((e) => <li key={e}><a className="text-accent underline break-all" href={`#/artifacts?folder=${encodeURIComponent(e.replace(/^.*?[\\/]otto_evidence[\\/]/, '').replace(/\\$/, '').split('\\')[0])}`}>{e}</a></li>)}</ul></section>}
      {card.commits.length > 0 && <section><h3 className="panel-title mb-1">Linked commits</h3><ul className="space-y-1">{card.commits.map((c) => <li key={c.hash} className="text-[12.5px] flex gap-2"><a className="mono text-accent underline" href={`#/git?commit=${c.hash}`}>{c.hash.slice(0, 8)}</a><span className="truncate">{c.subject}</span><Badge className="mono ml-auto">{c.method}</Badge></li>)}</ul></section>}
      {card.claims.length > 0 && <section><h3 className="panel-title mb-1">Active checkouts that look related (INFERRED)</h3><ul className="text-[12.5px] space-y-0.5">{card.claims.map((c, i) => <li key={i}><span className="mono">{c.path}</span> · {c.holder} · shared terms: {c.overlap.join(', ')}</li>)}</ul></section>}

      <section className="rounded-lg border border-line-strong p-3 space-y-3">
        <h3 className="panel-title flex items-center gap-1.5"><ShieldAlert className="size-3.5" aria-hidden />Write back to BACKLOG.md (gated: diff, lock, commit)</h3>
        {!card.checked ? (
          <div className="flex gap-2 items-end">
            <Field label="Proof line (required to tick)" hint="Rule 1: a log line, a test verdict or a screenshot.">{(id) => <input id={id} className={inputCls} value={proof} onChange={(e) => setProof(e.target.value)} placeholder="SELFTEST PASS | 52 checks …" />}</Field>
            <Button variant="subtle" disabledReason={!proof.trim() ? 'a proof line is required' : null} onClick={() => onWriteBack({ kind: 'backlog.edit', params: { itemKey: card.key, edit: 'tick', text: proof } })}>Tick…</Button>
          </div>
        ) : <Button size="sm" variant="ghost" onClick={() => onWriteBack({ kind: 'backlog.edit', params: { itemKey: card.key, edit: 'untick' } })}>Untick…</Button>}
        <div className="flex gap-2 items-end">
          <Field label="Add a note to the item">{(id) => <input id={id} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <Button variant="secondary" disabledReason={!note.trim() ? 'write the note' : null} onClick={() => onWriteBack({ kind: 'backlog.edit', params: { itemKey: card.key, edit: 'note', text: note } })}>Add note…</Button>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="panel-title">App-only fields</h3>
        <Field label="Owner">{(id) => <input id={id} className={inputCls} value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="DIRECTOR, otto, another agent…" />}</Field>
        <Field label="Labels (comma separated)">{(id) => <input id={id} className={inputCls} value={labels} onChange={(e) => setLabels(e.target.value)} />}</Field>
        <Field label="Notes">{(id) => <textarea id={id} className={textareaCls} rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        <Button size="sm" variant="primary" icon={<Save className="size-3.5" />} onClick={saveMeta}>Save app-only fields</Button>
      </section>
      <section>
        <h3 className="panel-title mb-1 flex items-center gap-1.5"><History className="size-3.5" aria-hidden />History (app-only changes)</h3>
        {hist.data?.history.length ? <ul className="text-[12px] space-y-1">{hist.data.history.map((h) => <li key={h.id} className={cx(!!h.undone && 'line-through text-subtle')}><Time iso={h.at} /> · {h.field}: <span className="mono">{(h.old_value ?? '∅').slice(0, 30)}</span> → <span className="mono">{(h.new_value ?? '∅').slice(0, 30)}</span></li>)}</ul> : <div className="text-[12px] text-subtle">No app-only changes yet.</div>}
      </section>
    </div>
  );
}

function SavedFilters({ filters, current, apply, onChanged }: { filters: BoardData['filters']; current: Record<string, unknown>; apply: (f: Record<string, unknown>) => void; onChanged: () => void }) {
  const [name, setName] = useState('');
  return (
    <div className="flex items-center gap-1">
      {filters.map((f) => <Tip key={f.id} label="Apply saved filter"><button type="button" className="h-7 px-2 rounded-md text-[12px] border border-line hover:bg-hover cursor-pointer" onClick={() => apply(JSON.parse(f.query_json))}>{f.name}</button></Tip>)}
      <input aria-label="Saved filter name" className={cx(inputCls, 'w-28 h-7')} placeholder="Save as…" value={name} onChange={(e) => setName(e.target.value)} />
      <Button size="sm" variant="ghost" disabledReason={!name.trim() ? 'name the filter' : null} onClick={async () => { await api.post('/api/filters', { view: 'board', name: name.trim(), query: current }); setName(''); onChanged(); }}>Save</Button>
    </div>
  );
}

export { EmptyState };
