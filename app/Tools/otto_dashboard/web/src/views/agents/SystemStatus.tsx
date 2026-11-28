import { memo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { relTime } from '../../lib/format';
import { cx } from '../../components/ui';
import type { AgentsData, Lane } from './model';
import { SPRING } from './motion';

// Lanes, locks and the scheduler as typography and hairlines rather than four identical cards.

function capacity(l: Lane): number | null {
  const m = /exactly\s+(\d+)/i.exec(l.limit);
  return m ? Number(m[1]) : null;
}

function LaneRow({ lane }: { lane: Lane }) {
  const [open, setOpen] = useState(false);
  const cap = capacity(lane);
  const full = cap !== null && lane.active >= cap;
  return (
    <li className={cx('ag-lane', lane.violation && 'is-violation')}>
      <button type="button" className="ag-lane-row" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!lane.holders.length}>
        <span className="ag-lane-name">{lane.lane}</span>
        <span className="ag-lane-slots" aria-hidden>
          {cap !== null
            ? Array.from({ length: cap }, (_, i) => <span key={i} className={cx(i < lane.active && 'is-held', full && 'is-full')} />)
            : Array.from({ length: Math.min(lane.active, 12) }, (_, i) => <span key={i} className="is-held" />)}
        </span>
        <span className="ag-lane-count tnum">{lane.active}<span className="ag-lane-limit"> / {cap ?? '∞'}</span></span>
      </button>
      {lane.violation && <div role="alert" className="ag-lane-alert">{lane.violation}</div>}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SPRING.heavy} className="overflow-hidden">
            <ul className="ag-holders">{lane.holders.map((h, i) => <li key={i} className="mono" title={h}>{h}</li>)}</ul>
            <p className="ag-foot">{lane.basis} · limit {lane.limit}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

export const SystemStatus = memo(function SystemStatus({ data }: { data: AgentsData }) {
  const { locks } = data;
  return (
    <section aria-label="System status" className="ag-section">
      <header className="ag-head"><h2 className="ag-label">Lanes</h2><span className="ag-rule" aria-hidden /><span className="ag-annot">concurrency rules</span></header>
      <ul className="ag-lanes">{data.lanes.map((l) => <LaneRow key={l.lane} lane={l} />)}</ul>

      <header className="ag-head mt-9"><h2 className="ag-label">Locks</h2><span className="ag-rule" aria-hidden /><span className="ag-annot">stale after {locks.staleMinutes} min · read-only</span></header>
      {locks.items.length === 0 ? <p className="ag-na">Nothing held. Editor, build and asset lanes are free.</p> : (
        <ul className="ag-locks">
          {locks.items.map((l) => (
            <li key={l.key}>
              <span className="ag-lock-path mono" title={l.path ?? l.name ?? ''}>{l.kind === 'lock' ? `${l.name} (global lock)` : l.path}</span>
              <span className={cx('ag-lock-age tnum', l.stale && 'is-stale')}>{l.ageMin} min{l.stale ? ' · stale' : ''}</span>
              <span className="ag-lock-why">{l.holder}{l.why ? ` — ${l.why}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {locks.editorSession && <p className="ag-foot">otto_editor.sh session: pid {locks.editorSession.pid} by {locks.editorSession.agent}, started {locks.editorSession.started}{locks.editorSession.stop_requested_epoch ? ' · stop requested' : ''}</p>}
      {locks.history.length > 0 && (
        <details className="ag-details"><summary>History ({locks.history.length})</summary>
          <ul>{locks.history.map((h) => <li key={h.key}><span className="mono truncate">{h.path ?? `${h.name} lock`}</span><span>{h.holder}</span><span>{h.active ? 'held' : `released ${relTime(h.released_at)}`}</span></li>)}</ul>
        </details>
      )}

      <header className="ag-head mt-9"><h2 className="ag-label">Scheduled</h2><span className="ag-rule" aria-hidden /></header>
      {data.scheduled.length
        ? <ul className="ag-locks">{data.scheduled.map((t) => <li key={t.name}><span className="ag-lock-path mono">{t.name}</span><span className="ag-lock-age">{t.state}</span><span className="ag-lock-why">next {t.next ?? '—'}</span></li>)}</ul>
        : <p className="ag-foot">No Task Scheduler entries match project / nightly / claude / mission. Claude Desktop scheduled tasks are not exposed on disk, so they cannot be listed.</p>}
    </section>
  );
});
