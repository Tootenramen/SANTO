import type { ReactNode } from 'react';
import { Badge, Button, Progress, Time, cx } from '../../components/ui';
import { short } from '../../lib/format';
import { Glyph, KIND_WORD, SHAPE_WORD } from './Glyph';
import { tokens, type CastNode, type NodeState } from './types';

// FOR EVERY NODE: who it is, what it is doing now, how long since it last did anything, how much context it has
// used, what locks and checkouts it holds, its last commit. Every figure says what it counts.

type Tone = 'ok' | 'warn' | 'crit' | 'neutral' | 'info';
export const STATE_TONE: Record<NodeState, Tone> = {
  you: 'neutral', working: 'ok', quiet: 'info', finished: 'neutral', closed: 'neutral', off: 'neutral', resting: 'info', waiting: 'warn', trouble: 'crit', idle: 'neutral',
};

export interface LiveLine { at: string; kind: 'otto' | 'tool' | 'result' | 'system'; text: string }
export interface WorkerExtra { live: LiveLine[]; cycles: string[]; hookBlocks: number | null; hookLastPct: number | null; cycle: number; sessionId: string | null }

const LINE_CLASS: Record<LiveLine['kind'], string> = { otto: 'text-fg', tool: 'text-info', result: 'text-muted', system: 'text-magenta font-medium' };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (<><dt>{label}</dt><dd>{children}</dd></>);
}

export function NodeDetail({ node, worker, onClose }: { node: CastNode; worker: WorkerExtra | null; onClose: () => void }) {
  const c = node.context;
  return (
    <section className="op-detail" aria-label={`Detail: ${node.name}`}>
      <header className="op-detail-head">
        <Glyph kind={node.kind} state={node.state} size={44} />
        <div className="min-w-0">
          <div className="op-detail-kind">{KIND_WORD[node.kind]} · drawn as a {SHAPE_WORD[node.kind]}</div>
          <h3 className="op-detail-name">{node.name}</h3>
        </div>
        {node.kind !== 'cd' && <Badge tone={STATE_TONE[node.state]}>{node.stateLabel}</Badge>}
      </header>

      <dl className="op-facts">
        <Row label="Who it is">{node.who}</Row>
        <Row label="What it is doing now">{node.doing}</Row>
        {node.kind !== 'cd' && (
          <>
            <Row label="Last did anything">
              {node.lastActivityAt ? <><Time iso={node.lastActivityAt} rel /> <span className="text-muted">(<Time iso={node.lastActivityAt} />)</span></> : 'Nothing on record.'}
            </Row>
            <Row label="Context used">
              {c.pct != null && (
                <div className="op-context">
                  <Progress value={Math.min(100, Math.round(c.pct))} max={100} label={`${node.name}: context used`} tone={c.pct >= 80 ? 'warn' : 'ok'} />
                  <span className="tnum">{Math.round(c.pct)}%</span>
                </div>
              )}
              {c.tokens != null && <div><span className="tnum">{tokens(c.tokens)}</span> tokens, rounded. A token is a piece of a word; the context is everything the agent is holding in mind at once.</div>}
              <div className="op-basis">{c.basis}</div>
            </Row>
            <Row label="Locks and checkouts it holds">
              {node.held.length === 0 ? <div>None.</div> : (
                <ul className="op-held">
                  {node.held.map((h, i) => (
                    <li key={i}>
                      <Badge tone={h.stale ? 'warn' : 'info'}>{h.kind}</Badge> <span className="mono break-all">{h.what}</span>
                      {h.ageMin != null && <span className="text-muted"> held for {h.ageMin} min{h.stale ? ', which is long enough to call stale' : ''}</span>}
                      {h.why && <div className="text-muted">Reason given: {h.why}</div>}
                    </li>
                  ))}
                </ul>
              )}
              <div className="op-basis">{node.heldNote}</div>
            </Row>
            <Row label="Last commit">
              {node.lastCommit
                ? <>
                    <div><a className="mc-link mono" href={`#/git?commit=${node.lastCommit.hash}`}>{short(node.lastCommit.hash)}</a> {node.lastCommit.subject}</div>
                    {node.lastCommit.at && <div className="text-muted"><Time iso={node.lastCommit.at} rel /> (<Time iso={node.lastCommit.at} />)</div>}
                    <div className="op-basis">{node.lastCommit.basis}</div>
                  </>
                : <div>None. {node.commitNote}</div>}
            </Row>
            {node.lastSaid && <Row label="The last thing it said"><q className="op-said">{node.lastSaid}</q></Row>}
          </>
        )}
        {node.facts.map((f) => <Row key={f.label} label={f.label}>{f.time ? <><Time iso={f.time} rel /> <span className="text-muted">(<Time iso={f.time} seconds />)</span> </> : null}<span className="break-words">{f.value}</span></Row>)}
      </dl>

      {worker && (
        <div className="op-worker-extra">
          <h4>Its live feed</h4>
          <p className="op-basis">The last lines of its LIVE.md: one line for each message, each tool it used and each result, written while a session runs.</p>
          {worker.live.length === 0
            ? <p className="text-muted text-[13px]">No line yet. It has never run a session under the supervised operation.</p>
            : <div className="op-feed scroll-thin" tabIndex={0} role="log" aria-label={`${node.name}: live feed`}>
                {worker.live.map((l, i) => <div key={i} className={cx('whitespace-pre-wrap break-words', LINE_CLASS[l.kind])}>{l.at && <span className="text-muted mr-2 tnum">[{l.at}]</span>}{l.text}</div>)}
              </div>}
          <dl className="op-facts op-facts-tight">
            <Row label="Times its stop rule sent it back to work">{worker.hookBlocks ?? 0}{worker.hookLastPct != null ? `, the last at ${worker.hookLastPct}% context` : ''}. A session may not end before it has used 80% of its context, unless its queue is empty.</Row>
            <Row label="Session number">{worker.cycle || 'none yet'}</Row>
          </dl>
        </div>
      )}
      <div className="op-detail-foot"><Button variant="secondary" size="sm" onClick={onClose}>Close</Button></div>
    </section>
  );
}
