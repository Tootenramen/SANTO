import { memo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { fmtNum } from '../../lib/format';
import { Time } from '../../components/ui';
import type { Agent } from './model';
import { DEPTH, SPRING, TIMING, swap } from './motion';
import { AgentStatus } from './AgentStatus';
import { usePointerTilt } from './usePointerPhysics';

// The identity plate that sits on the stage over the focused body. Content replaces content with a
// directional slide (down the index = up the plate), so the change reads as the same object moving.

export const AgentFocus = memo(function AgentFocus({ agent, index, total, dir, onInspect }: { agent: Agent | null; index: number; total: number; dir: number; onInspect: () => void }) {
  const tilt = usePointerTilt<HTMLDivElement>(0.8);
  if (!agent) return null;
  const s = agent.session;
  const figures: Array<[string, number | null, boolean?]> = [
    ['tool calls', s?.tool_calls ?? null],
    ['errors', s?.tool_errors ?? null, !!s?.tool_errors],
    ['output tokens', s?.output_tokens || null],
    ['your prompts', s?.user_turns ?? null],
  ];
  return (
    <div className="ag-plate-wrap" style={{ perspective: DEPTH.perspective }}>
      <motion.div ref={tilt.ref} style={tilt.style} className="ag-plate">
        <div className="ag-label flex items-center gap-3">
          <span>Focus</span>
          <span className="tnum">{String(index + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}</span>
          <span className="ag-rule flex-1" aria-hidden />
        </div>
        <div className="relative overflow-hidden mt-2 min-h-[2.3em] ag-title-box">
          <AnimatePresence mode="popLayout" custom={dir} initial={false}>
            <motion.h2 key={agent.id} custom={dir} variants={swap} initial="enter" animate="center" exit="exit" transition={SPRING.settle} className="ag-title">
              {agent.title}
            </motion.h2>
          </AnimatePresence>
        </div>
        <AnimatePresence mode="popLayout" custom={dir} initial={false}>
          <motion.div key={agent.id} custom={dir} variants={swap} initial="enter" animate="center" exit="exit" transition={{ ...SPRING.settle, delay: TIMING.stagger }}>
            <div className="ag-meta">
              <AgentStatus state={agent.state} label />
              <span className="mono">{agent.name}</span>
              {agent.pid && <span className="tnum">pid {agent.pid}</span>}
              <span className="mono">{s?.model ?? 'model not recorded'}</span>
              <span>last observed {agent.lastAt ? <Time iso={agent.lastAt} rel /> : 'never'}</span>
            </div>
            <dl className="ag-figures">
              {figures.map(([k, v, warn], i) => (
                <motion.div key={k} initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...SPRING.settle, delay: TIMING.stagger * (i + 2) }}>
                  <dt>{k}</dt>
                  <dd className={warn ? 'is-warn' : undefined}>{v === null ? <span className="ag-na">—</span> : fmtNum(v)}</dd>
                </motion.div>
              ))}
            </dl>
          </motion.div>
        </AnimatePresence>
        <motion.button type="button" onClick={onInspect} className="ag-cta" whileTap={{ scale: DEPTH.pressScale }} transition={SPRING.snappy}>
          Full timeline <span aria-hidden>→</span>
        </motion.button>
      </motion.div>
    </div>
  );
});
