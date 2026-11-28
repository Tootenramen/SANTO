import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import { Webhook } from 'lucide-react';
import { useApi, useRoute, setParam } from '../lib/hooks';
import { Badge, Button, Drawer, ErrorState, Skeleton, Time, Tip } from '../components/ui';
import { EventLine, type ApiEvent } from '../components/events';
import { ActionDialog, type ActionRequest } from '../components/actions';
import { fmtNum } from '../lib/format';
import { deriveAgents, type AgentsData, type Session } from './agents/model';
import { SPRING } from './agents/motion';
import { useReducedMotion } from './agents/useReducedMotion';
import { AgentRail } from './agents/AgentRail';
import { AgentFocus } from './agents/AgentFocus';
import { AgentActivity } from './agents/AgentActivity';
import { SystemStatus } from './agents/SystemStatus';
import { SessionArchive } from './agents/SessionArchive';
import { MemoryLedger } from './agents/MemoryLedger';

// three.js only loads with the stage
const AgentsScene = lazy(() => import('./agents/AgentsScene'));

export default function Agents() {
  const route = useRoute();
  const { data, error, loading, reload } = useApi<AgentsData>('/api/agents', { refreshOn: ['lock', 'ingest'], debounceMs: 1500, intervalMs: 30_000 });
  const [action, setAction] = useState<ActionRequest | null>(null);
  const [dir, setDir] = useState(1);
  const reduced = useReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  const sessionParam = route.params.get('session');
  const inspect = route.params.get('inspect');
  const memory = route.params.get('memory');

  const agents = useMemo(() => (data ? deriveAgents(data, sessionParam) : []), [data, sessionParam]);
  const focusId = sessionParam && agents.some((a) => a.id === sessionParam) ? sessionParam : agents[0]?.id ?? null;
  const index = agents.findIndex((a) => a.id === focusId);
  const focus = index >= 0 ? agents[index] : null;
  const liveIds = useMemo(() => new Set(data?.live.filter((l) => l.alive).map((l) => l.sessionId) ?? []), [data]);

  const select = useCallback((id: string, reveal = false) => {
    const next = agents.findIndex((a) => a.id === id);
    setDir(next >= index ? 1 : -1);
    setParam('session', id);
    if (reveal) stage.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }, [agents, index, reduced]);
  const step = useCallback((d: 1 | -1) => { if (agents.length) select(agents[(index + d + agents.length) % agents.length].id); }, [agents, index, select]);
  const fromArchive = useCallback((id: string) => select(id, true), [select]);

  if (error) return <ErrorState error={error} retry={reload} />;
  if (loading || !data) return <Skeleton lines={12} />;

  const working = agents.filter((a) => a.state === 'working').length;
  const stale = data.locks.items.filter((l) => l.stale).length;

  return (
    <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>
      <div className="ag-root">
        <header className="ag-top">
          <h1>Agents</h1>
          <p className="ag-summary">
            <span className="tnum">{liveIds.size}</span> running, <span className="tnum">{working}</span> working now.{' '}
            <span className="tnum">{data.locks.items.length}</span> locks held{stale ? <>, <span className="text-amber tnum">{stale} stale</span></> : null}.
            <span className="ag-summary-note"> Session mode {data.sessionMode} — only what the transcripts contain, no hidden reasoning.</span>
            {/* this page draws running chats; which of them is an orchestrator, a worker or a subagent is on the Otto page */}
            <span className="ag-summary-note"> Orchestrator chats, the five workers and their subagents are on <a className="mc-link" href="#/otto">the Otto page</a>.</span>
          </p>
          <div className="ag-top-actions">
            {data.hooksInstalled
              ? <Button size="sm" variant="ghost" icon={<Webhook className="size-3.5" />} onClick={() => setAction({ kind: 'hooks.uninstall', params: {} })}>Remove hooks…</Button>
              : <Tip label="Optional deeper feed. Edits ~/.claude/settings.json after you review the diff."><span><Button size="sm" variant="ghost" icon={<Webhook className="size-3.5" />} onClick={() => setAction({ kind: 'hooks.install', params: {} })}>Install Claude hooks…</Button></span></Tip>}
          </div>
        </header>

        <div ref={stage} className="ag-stage-grid">
          <div className="ag-stage" tabIndex={0} aria-label="Agent orbit. Left and right arrows change the focused agent."
            onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } }}>
            {agents.length ? (
              <>
                <Suspense fallback={null}><AgentsScene agents={agents} focusId={focusId} onSelect={select} onStep={step} /></Suspense>
                <div className="ag-scrim" aria-hidden />
                <AgentFocus agent={focus} index={index} total={agents.length} dir={dir} onInspect={() => focusId && setParam('inspect', focusId)} />
              </>
            ) : (
              <div className="ag-empty"><p className="ag-title">Nothing in orbit.</p><p className="ag-na">No Claude Code process is running. Past sessions are in the archive below — choose one to bring it into focus.</p></div>
            )}
          </div>
          {agents.length > 0 && <AgentRail agents={agents} focusId={focusId} onSelect={select} />}
        </div>

        <div className="ag-lower">
          {focus ? <AgentActivity key={focus.id} agent={focus} /> : <div />}
          <SystemStatus data={data} />
        </div>

        <motion.div initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-60px' }} transition={SPRING.heavy}>
          <SessionArchive sessions={data.sessions} liveIds={liveIds} focusId={focusId} onSelect={fromArchive} />
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-60px' }} transition={SPRING.heavy}>
          <MemoryLedger focus={memory} />
        </motion.div>

        <Drawer open={!!inspect} onOpenChange={(v) => !v && setParam('inspect', null)} title="Session" width="max-w-3xl">{inspect && <SessionDetail id={inspect} />}</Drawer>
        <ActionDialog request={action} onClose={() => setAction(null)} onDone={() => reload()} />
      </div>
    </MotionConfig>
  );
}

function SessionDetail({ id }: { id: string }) {
  const { data, error, loading } = useApi<{ session: Session & { files: string[] }; events: ApiEvent[]; hooks: ApiEvent[]; live: { alive: boolean; pid: number } | null; note: string }>(`/api/agents/sessions/${id}`, { refreshOn: ['ingest'], debounceMs: 2000 });
  if (error) return <div className="p-4"><ErrorState error={error} /></div>;
  if (loading || !data) return <div className="p-4"><Skeleton lines={10} /></div>;
  const s = data.session;
  return (
    <div className="p-4 space-y-4">
      <div>
        <div className="flex flex-wrap gap-1.5 mb-1">{data.live?.alive ? <Badge tone="ok">process running (pid {data.live.pid})</Badge> : <Badge>not running</Badge>}{s.relevant ? <Badge tone="accent">this project</Badge> : <Badge>not matched to this project</Badge>}<Badge className="mono">{s.model ?? 'model not recorded'}</Badge></div>
        <h3 className="text-[15px] font-semibold">{s.title ?? s.id}</h3>
        <div className="text-[12px] text-muted"><Time iso={s.started_at} /> → last observed <Time iso={s.last_at} /> · {s.cwd}</div>
        <p className="text-[11.5px] text-subtle mt-1">{data.note}</p>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12.5px]">
        {[['Your prompts', s.user_turns], ['Assistant messages', s.assistant_msgs], ['Tool calls', s.tool_calls], ['Tool errors', s.tool_errors], ['Commands', s.commands], ['Subagent records', s.sidechain_msgs], ['Input tokens', s.input_tokens], ['Output tokens', s.output_tokens]].map(([k, v]) => (
          <div key={String(k)} className="rounded-lg bg-surface-2 p-2"><div className="text-subtle text-[11px]">{k}</div><div className="tnum font-semibold">{fmtNum(Number(v))}</div></div>
        ))}
      </div>
      <div>
        <div className="panel-title mb-1">Timeline (newest first, {data.events.length})</div>
        <div className="rounded-lg border hairline divide-y divide-[var(--border)] max-h-[60vh] overflow-y-auto scroll-thin">{data.events.map((e) => <EventLine key={e.id} ev={e} compact onOpen={(x) => setParam('event', x)} />)}</div>
      </div>
    </div>
  );
}
