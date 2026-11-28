import { useMemo } from 'react';
import { useApi, useRoute, setParam } from '../lib/hooks';
import { Badge, Drawer, ErrorState, PageHeader, Panel, Skeleton, Time } from '../components/ui';
import { Cast } from './operation/Cast';
import { Console } from './operation/Console';
import { NodeDetail, type WorkerExtra } from './operation/NodeDetail';
import { Chats, Proof, Switch, Timeline, Trouble, Waiting, Words } from './operation/Sections';
import { span, type CastNode, type OperationView } from './operation/types';

// OTTO: WHO IS DOING WHAT (VIBE_CODEX.md sec60.4, sec62). The route is still "otto", so old links work.
// Read-only: this view never starts, stops or edits anything. It shows what /api/operation reports (the cast, the
// switch, trouble, what waits on the DIRECTOR, the proof) and, for a worker, the live feed /api/otto already carried.
// Both refresh over the SSE channel "otto", which server/sources/otto.ts publishes about every 2 s.

interface LoopWorker extends WorkerExtra { id: string }
interface LoopData { workers: LoopWorker[] }

const SECTIONS: Array<[string, string]> = [
  ['cast', 'The cast'], ['chats', 'Chats and subagents'], ['timeline', 'What happened'], ['switch', 'The switch'],
  ['trouble', 'Trouble'], ['waiting', 'Waiting on you'], ['proof', 'Proof'], ['words', 'Words'],
];

const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export default function OttoLoop() {
  const route = useRoute();
  const { data, error, loading, reload } = useApi<OperationView>('/api/operation', { refreshOn: ['otto'], debounceMs: 1200, intervalMs: 15_000 });
  const { data: loop } = useApi<LoopData>('/api/otto', { refreshOn: ['otto'], debounceMs: 1200, intervalMs: 5000 });
  const wanted = route.params.get('node');

  const everyone = useMemo<CastNode[]>(() => {
    if (!data) return [];
    const apart = [...data.cast.probes, ...data.cast.others].flatMap((g) => [g.node, ...g.subagents]);
    return [...data.cast.nodes, ...apart];
  }, [data]);

  if (error) return <ErrorState error={error} retry={reload} />;
  if (loading || !data) return <Skeleton lines={14} />;

  const m = data.machine;
  const c = data.cast.counts;
  const node = wanted ? everyone.find((n) => n.id === wanted) ?? null : null;
  const worker = node?.workerId ? loop?.workers.find((w) => w.id === node.workerId) ?? null : null;
  const select = (id: string) => setParam('node', id);

  return (
    <div className="op-split">
      <aside className="op-split-left" aria-label="Live console"><Console /></aside>
    <div className="op op-split-right">
      <PageHeader
        title="Otto"
        subtitle="Who is doing what. Every agent that works on this project, what each is doing this minute, and what waits on you. This page only reads: it never starts, stops or edits anything."
        actions={<>
          <Badge tone={m.on ? 'ok' : 'neutral'}>machine {m.on ? 'on' : 'off'}</Badge>
          <Badge tone={m.supervisor.running ? 'ok' : 'warn'}>supervisor {m.supervisor.running ? 'running' : 'not running'}</Badge>
        </>}
      />

      <section className="op-machine" aria-label="The machine">
        <div>
          <span className="op-eyebrow">The machine is</span>
          <strong className={`op-machine-big ${m.on ? 'is-on' : 'is-off'}`}>{m.on ? 'ON' : 'OFF'}</strong>
        </div>
        <div className="op-machine-say">
          <p className="op-lead">{m.sentence}</p>
          <p>
            {!m.supervisor.known
              ? 'The supervisor has never written a status here.'
              : <>The supervisor, the watcher that restarts a worker whose process has died, is <b>{m.supervisor.running ? 'running' : 'not running'}</b>. Its last status is {span(m.supervisor.ageSec)} old{m.supervisor.at ? <> (<Time iso={m.supervisor.at} seconds />)</> : null}{m.supervisor.running && m.supervisor.pid != null ? `, process id ${m.supervisor.pid}` : ''}. {m.supervisor.intervalSec != null ? `It writes one every ${m.supervisor.intervalSec} seconds; ` : ''}{m.supervisor.staleAfterSec != null ? `a status older than ${m.supervisor.staleAfterSec} seconds means it has stopped.` : ''}</>}
          </p>
          <ul className="op-count">
            <li><b className="tnum">{c.orchestratorChats}</b> orchestrator chat{c.orchestratorChats === 1 ? '' : 's'}</li>
            <li><b className="tnum">{c.workers}</b> category workers, <b className="tnum">{c.workersWorking}</b> working</li>
            <li><b className="tnum">{c.subagents}</b> subagent{c.subagents === 1 ? '' : 's'}, {c.subagents === 0 ? 'none started' : c.subagentsWorking === 0 ? 'all finished' : <><b className="tnum">{c.subagentsWorking}</b> working</>}</li>
            <li><b className="tnum">{c.probes}</b> probe{c.probes === 1 ? '' : 's'}: tests, not workers</li>
            <li>{m.watchLabel}: {m.watchedProcesses === 0 ? 'not running' : `${m.watchedProcesses} process${m.watchedProcesses === 1 ? '' : 'es'}`}; {m.buildRunning ? 'a build is running' : 'no build running'}</li>
          </ul>
        </div>
      </section>

      <nav className="op-toc" aria-label="On this page">
        {SECTIONS.map(([id, label]) => <button key={id} type="button" onClick={() => jump(id)}>{label}{id === 'waiting' ? <span className="px-count">{data.waiting.open}</span> : id === 'trouble' && data.trouble.count > 0 ? <span className="px-count is-red">{data.trouble.count}</span> : null}</button>)}
      </nav>

      <Panel id="cast" title="The cast" subtitle="You at the top, then the chats you talk to, then the five workers, each with the subagents it started. Press any of them to read about it.">
        <Cast view={data} selected={node?.id ?? null} onSelect={select} />
      </Panel>

      <Chats view={data} onSelect={select} selected={node?.id ?? null} />
      <Timeline view={data} />
      <Switch view={data} />
      <Trouble view={data} />
      <Waiting view={data} />
      <Proof view={data} />
      <Words />

      <Panel title="To change anything, use the control script" subtitle="Mission Control has no button for these on purpose. Run them in PowerShell, in the project folder.">
        <dl className="op-facts">
          <dt>See the state</dt><dd><code className="op-path">powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 status</code></dd>
          <dt>Turn the machine on</dt><dd><code className="op-path">Tools\otto_ctl.ps1 on</code> Your decision only. It is the one thing that removes the stop marker.</dd>
          <dt>Turn it off</dt><dd><code className="op-path">Tools\otto_ctl.ps1 off</code> Add <code className="op-path">-Now</code> to end running workers at once, or <code className="op-path">-Category &lt;id&gt;</code> to stop one.</dd>
          <dt>The same state as a text file</dt><dd><code className="op-path">Saved\otto_orchestrator_status.md</code></dd>
        </dl>
      </Panel>

      {/* one agent in full, beside whatever you were looking at. It stays open while you press other agents. */}
      <Drawer open={!!node} onOpenChange={(v) => !v && setParam('node', null)} title="About this agent" width="max-w-2xl">
        {node && <NodeDetail node={node} worker={worker} onClose={() => setParam('node', null)} />}
      </Drawer>
    </div>
    </div>
  );
}
