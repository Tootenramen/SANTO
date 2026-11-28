import { memo, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useApi } from '../../lib/hooks';
import { Time } from '../../components/ui';
import type { ApiEvent } from '../../components/events';
import type { Agent, Session } from './model';
import { SPRING, TIMING } from './motion';

// What the focused agent has actually done: a cadence strip over its lifetime, the most recent steps,
// and the first / last words. Commands are shown by their one-line description, never the raw command.

interface Detail { session: Session & { files: string[] }; events: ApiEvent[]; note: string }

const BINS = 56;
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

function describe(e: ApiEvent): { tool: string; what: string } {
  const tool = e.payload?.tool ?? e.type.replace(/^claude\./, '');
  if (e.type === 'claude.command') return { tool, what: e.summary ?? 'command' };
  if (e.payload?.target) return { tool, what: base(String(e.payload.target)) };
  return { tool, what: e.summary ?? '' };
}

export const AgentActivity = memo(function AgentActivity({ agent }: { agent: Agent }) {
  const { data } = useApi<Detail>(`/api/agents/sessions/${agent.id}`, { refreshOn: ['ingest'], debounceMs: 2500 });
  const [filesOpen, setFilesOpen] = useState(false);

  const cadence = useMemo(() => {
    if (!data?.events.length) return null;
    const times = data.events.map((e) => Date.parse(e.occurredAt)).filter(Number.isFinite);
    const lo = Math.min(...times), hi = Math.max(...times);
    const bins = new Array(BINS).fill(0), errs = new Array(BINS).fill(0);
    data.events.forEach((e, i) => { const b = Math.min(BINS - 1, Math.floor(((times[i] - lo) / Math.max(1, hi - lo)) * BINS)); bins[b]++; if (e.severity === 'error' || e.status === 'error') errs[b]++; });
    return { bins, errs, max: Math.max(...bins), lo, hi };
  }, [data]);

  const recent = data?.events.slice(0, 7) ?? [];
  const s = data?.session;
  return (
    <section aria-label="Focused agent activity" className="ag-section">
      <header className="ag-head"><h2 className="ag-label">Activity</h2><span className="ag-rule" aria-hidden /><span className="ag-annot">{data ? `${data.events.length} recorded steps` : 'reading transcript…'}</span></header>

      <div className="ag-cadence" role="img" aria-label={cadence ? `Activity over the session: ${data!.events.length} steps` : 'No activity recorded'}>
        {Array.from({ length: BINS }, (_, i) => {
          const v = cadence ? cadence.bins[i] / Math.max(1, cadence.max) : 0;
          return <motion.span key={i} className={cadence?.errs[i] ? 'is-err' : undefined} initial={false} animate={{ scaleY: Math.max(0.04, v) }} transition={{ ...SPRING.heavy, delay: i * 0.004 }} />;
        })}
      </div>
      {cadence && <div className="ag-axis"><Time iso={new Date(cadence.lo).toISOString()} /><Time iso={new Date(cadence.hi).toISOString()} /></div>}

      <ol className="ag-steps">
        <AnimatePresence initial={false}>
          {recent.map((e, i) => { const d = describe(e); return (
            <motion.li key={e.id} layout initial={{ x: -14, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ opacity: 0 }} transition={{ ...SPRING.settle, delay: i * TIMING.stagger }}>
              <Time iso={e.occurredAt} className="ag-step-t" />
              <span className="ag-step-tool mono">{d.tool}</span>
              <span className="ag-step-what" title={d.what}>{d.what}</span>
            </motion.li>
          ); })}
        </AnimatePresence>
        {data && !recent.length && <li className="ag-na">No steps recorded for this session.</li>}
      </ol>

      {s && (s.first_prompt || s.last_text) && (
        <div className="ag-words">
          {s.first_prompt && <figure><figcaption className="ag-label">Asked</figcaption><blockquote>{s.first_prompt}</blockquote></figure>}
          {s.last_text && <figure><figcaption className="ag-label">Last said</figcaption><blockquote>{s.last_text}</blockquote></figure>}
        </div>
      )}

      {s && s.files.length > 0 && (
        <div className="mt-5">
          <button type="button" className="ag-disclose" aria-expanded={filesOpen} onClick={() => setFilesOpen(!filesOpen)}>
            <motion.span animate={{ rotate: filesOpen ? 90 : 0 }} transition={SPRING.snappy} aria-hidden>›</motion.span> Files it edited <span className="tnum">({s.files.length})</span>
          </button>
          <AnimatePresence initial={false}>
            {filesOpen && (
              <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SPRING.heavy} className="overflow-hidden">
                <li><ul tabIndex={0} aria-label="Files it edited" className="ag-files scroll-thin">{s.files.map((f) => <li key={f} className="mono" title={f}>{f}</li>)}</ul></li>
              </motion.ul>
            )}
          </AnimatePresence>
        </div>
      )}
      {data?.note && <p className="ag-foot">{data.note}</p>}
    </section>
  );
});
