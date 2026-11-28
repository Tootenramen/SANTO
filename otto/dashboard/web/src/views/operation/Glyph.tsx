import type { NodeKind, NodeState } from './types';

// One mark per agent. The OUTLINE says what it is, the mark INSIDE says what state it is in, and the word beside it
// says both again. Colour only repeats what shape and word already say, so the picture still reads in greyscale.

const SHAPE: Record<NodeKind, string> = {
  cd: 'M16 3a13 13 0 1 0 0 26a13 13 0 1 0 0-26Z',                                  // circle: a person
  orchestrator: 'M9 4h14a5 5 0 0 1 5 5v14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Z', // rounded square: a chat
  chat: 'M9 4h14a5 5 0 0 1 5 5v14a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Z',
  worker: 'M16 2.5 27.7 9.2v13.6L16 29.5 4.3 22.8V9.2Z',                           // hexagon: a category worker
  subagent: 'M16 3 29 16 16 29 3 16Z',                                             // diamond: a subagent
  probe: 'M16 4 29 27H3Z',                                                         // triangle: a probe or test
};

export const SHAPE_WORD: Record<NodeKind, string> = {
  cd: 'circle', orchestrator: 'rounded square', chat: 'rounded square', worker: 'hexagon', subagent: 'diamond', probe: 'triangle',
};

const FILLED: NodeState[] = ['working', 'trouble', 'you'];
const DASHED: NodeState[] = ['off', 'idle', 'closed'];

function Mark({ state, kind }: { state: NodeState; kind: NodeKind }) {
  // a triangle is narrow at the top, so its mark sits lower
  const dy = kind === 'probe' ? 4 : 0;
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (state) {
    case 'working': return <path d={`M13 ${11 + dy}v10l8-5Z`} fill="var(--op-mark)" stroke="var(--op-mark)" strokeWidth={1.4} strokeLinejoin="round" />;
    case 'trouble': return <g stroke="var(--op-mark)" strokeWidth={2.6} strokeLinecap="round"><path d={`M16 ${9 + dy}v8`} /><path d={`M16 ${22 + dy}v.2`} /></g>;
    case 'finished': return <path d={`M10.5 ${16.5 + dy}l3.6 3.6 7.4-7.6`} {...p} />;
    case 'quiet': return <circle cx={16} cy={16 + dy} r={3.4} {...p} />;
    case 'closed': return <path d={`M11 ${16 + dy}h10`} {...p} />;
    case 'off': return <rect x={12} y={12 + dy} width={8} height={8} rx={1.2} fill="currentColor" />;
    case 'resting': return <g {...p}><path d={`M13 ${11.5 + dy}v9`} /><path d={`M19 ${11.5 + dy}v9`} /></g>;
    case 'waiting': return <g {...p} strokeWidth={2}><circle cx={16} cy={16 + dy} r={5.4} /><path d={`M16 ${13 + dy}v3.2l2.2 1.4`} /></g>;
    default: return null;
  }
}

export function Glyph({ kind, state, size = 32, className }: { kind: NodeKind; state: NodeState; size?: number; className?: string }) {
  const filled = FILLED.includes(state);
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden focusable="false" className={`op-glyph is-${state}${className ? ` ${className}` : ''}`}>
      <path d={SHAPE[kind]} fill={filled ? 'currentColor' : 'var(--op-glyph-ground, transparent)'} stroke="currentColor" strokeWidth={2} strokeLinejoin="round"
        strokeDasharray={DASHED.includes(state) || kind === 'chat' ? '3.4 3' : undefined} />
      <Mark state={state} kind={kind} />
    </svg>
  );
}

export const KIND_WORD: Record<NodeKind, string> = {
  cd: 'you', orchestrator: 'orchestrator chat', chat: 'another chat', worker: 'category worker', subagent: 'subagent', probe: 'probe or test',
};

/** The key under the picture: every shape and every mark, each with its word. */
export function Legend() {
  const kinds: NodeKind[] = ['cd', 'orchestrator', 'worker', 'subagent', 'probe'];
  const states: Array<[NodeState, string]> = [['working', 'working'], ['quiet', 'open but quiet'], ['finished', 'finished'], ['resting', 'resting'], ['waiting', 'waiting'], ['off', 'off'], ['closed', 'closed'], ['trouble', 'held back']];
  return (
    <div className="op-legend">
      <div>
        <span className="op-legend-h">The outline says what it is</span>
        <ul>{kinds.map((k) => <li key={k}><Glyph kind={k} state="quiet" size={20} className="is-key" /><span>{KIND_WORD[k]}</span></li>)}</ul>
      </div>
      <div>
        <span className="op-legend-h">The mark inside says what it is doing</span>
        <ul>{states.map(([s, w]) => <li key={s}><Glyph kind="worker" state={s} size={20} /><span>{w}</span></li>)}</ul>
      </div>
    </div>
  );
}
