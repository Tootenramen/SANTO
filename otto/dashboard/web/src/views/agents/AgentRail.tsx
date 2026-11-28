import { memo, useRef } from 'react';
import { motion } from 'motion/react';
import { relTime } from '../../lib/format';
import { cx } from '../../components/ui';
import { STATE_LABEL, type Agent } from './model';
import { SPRING } from './motion';
import { AgentStatus } from './AgentStatus';

// The index of agents beside the stage. Desktop: a quiet vertical list with one travelling marker.
// Mobile: the same list becomes a horizontal strip with snap and native momentum.

export const AgentRail = memo(function AgentRail({ agents, focusId, onSelect }: { agents: Agent[]; focusId: string | null; onSelect: (id: string) => void }) {
  const list = useRef<HTMLOListElement>(null);
  const move = (dir: number) => {
    const i = agents.findIndex((a) => a.id === focusId);
    const next = agents[(i + dir + agents.length) % agents.length];
    if (!next) return;
    onSelect(next.id);
    requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>(`[data-id="${next.id}"]`)?.focus());
  };
  return (
    <nav aria-label="Agents" className="ag-rail">
      <div className="ag-label px-1 pb-2 hidden lg:flex"><span>Index</span><span className="ml-auto tnum">{String(agents.length).padStart(2, '0')}</span></div>
      <ol ref={list} className="ag-rail-list scroll-thin"
        onKeyDown={(e) => { if (['ArrowDown', 'ArrowRight'].includes(e.key)) { e.preventDefault(); move(1); } if (['ArrowUp', 'ArrowLeft'].includes(e.key)) { e.preventDefault(); move(-1); } }}>
        {agents.map((a, i) => {
          const on = a.id === focusId;
          return (
            <li key={a.id} className="relative">
              {on && <motion.span layoutId="ag-rail-mark" className="ag-rail-mark" transition={SPRING.snappy} aria-hidden />}
              <motion.button type="button" data-id={a.id} aria-current={on ? 'true' : undefined} tabIndex={on || (!focusId && i === 0) ? 0 : -1}
                onClick={() => onSelect(a.id)} whileTap={{ scale: 0.97 }} transition={SPRING.snappy}
                className={cx('ag-rail-item', on && 'is-on')}
                aria-label={`${a.name}: ${a.title}, ${STATE_LABEL[a.state]}`}>
                <span className="ag-rail-n tnum">{String(i + 1).padStart(2, '0')}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="mono truncate text-[12px]">{a.name}</span><AgentStatus state={a.state} /></span>
                  <span className="ag-rail-title">{a.title}</span>
                </span>
                <span className="ag-rail-age tnum">{a.lastAt ? relTime(a.lastAt).replace(' ago', '') : '—'}</span>
              </motion.button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
});
