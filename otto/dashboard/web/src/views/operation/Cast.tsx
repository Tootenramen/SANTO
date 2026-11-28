import { cx, Time } from '../../components/ui';
import { Glyph, KIND_WORD, Legend } from './Glyph';
import type { CastNode, OperationView } from './types';

// THE CAST AS A PICTURE. Three tiers, top to bottom: you, the orchestrator chats, the five category workers. Under
// each chat and each worker hang the subagents it started. One button per agent; pressing it opens its detail.

function NodeButton({ node, selected, onSelect }: { node: CastNode; selected: boolean; onSelect: (id: string) => void }) {
  return (
    <button type="button" className={cx('op-node', `is-${node.state}`, selected && 'is-selected')} aria-pressed={selected} onClick={() => onSelect(node.id)}>
      <Glyph kind={node.kind} state={node.state} size={40} />
      <span className="op-node-text">
        <span className="op-node-kind">{node.kind === 'cd' ? 'the director' : KIND_WORD[node.kind]}</span>
        <span className="op-node-name">{node.name}</span>
        {node.kind !== 'cd' && <span className="op-node-state">{node.stateLabel}</span>}
      </span>
      <span className="op-node-doing">{node.doing}</span>
      {node.lastActivityAt && <span className="op-node-age">last did something <Time iso={node.lastActivityAt} rel /></span>}
    </button>
  );
}

function Subagents({ subs, selected, onSelect, none }: { subs: CastNode[]; selected: string | null; onSelect: (id: string) => void; none: string }) {
  if (!subs.length) return <p className="op-subs-none">{none}</p>;
  const groups = new Map<string, CastNode[]>();
  for (const s of subs) { const k = s.group ?? ''; groups.set(k, [...(groups.get(k) ?? []), s]); }
  return (
    <div className="op-subs">
      {[...groups.entries()].map(([g, list]) => {
        const working = list.filter((s) => s.state === 'working').length;
        return (
          <div key={g || 'loose'} className="op-subgroup">
            <span className="op-subgroup-name">
              {g ? <>run “{g}”: </> : null}{list.length} subagent{list.length === 1 ? '' : 's'}, {working === 0 ? 'all finished' : `${working} working, ${list.length - working} finished`}
            </span>
            <ul>
              {list.map((s) => (
                <li key={s.id}>
                  <button type="button" className={cx('op-chip', `is-${s.state}`, selected === s.id && 'is-selected')} aria-pressed={selected === s.id} onClick={() => onSelect(s.id)}>
                    <Glyph kind="subagent" state={s.state} size={18} />
                    <span className="op-chip-name">{s.name}</span>
                    <span className="op-chip-state">{s.stateLabel}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function Cast({ view, selected, onSelect }: { view: OperationView; selected: string | null; onSelect: (id: string) => void }) {
  const nodes = view.cast.nodes;
  const cd = nodes.find((n) => n.kind === 'cd');
  const workers = nodes.filter((n) => n.kind === 'worker');
  const subsOf = (id: string) => nodes.filter((n) => n.kind === 'subagent' && n.parent === id);
  const chats = view.cast.orchestrators;
  return (
    <div className="op-cast">
      <div className="op-tier">
        <div className="op-row op-row-one">{cd && <NodeButton node={cd} selected={selected === cd.id} onSelect={onSelect} />}</div>
      </div>

      <div className="op-join" aria-hidden><span>you talk to</span></div>
      <div className="op-tier">
        <h3 className="op-tier-name">Orchestrator chats <span>{chats.length === 0 ? 'none found' : `${chats.length} on this computer`}</span></h3>
        {chats.length === 0
          ? <p className="op-subs-none">No chat that began with “You are Otto MC” was found under your Claude folder.</p>
          : <div className="op-row op-row-chats">
              {chats.map((g) => (
                <div key={g.node.id} className="op-branch">
                  <NodeButton node={g.node} selected={selected === g.node.id} onSelect={onSelect} />
                  <Subagents subs={g.subagents} selected={selected} onSelect={onSelect} none="It started no subagent." />
                </div>
              ))}
            </div>}
      </div>

      <div className="op-join" aria-hidden><span>the orchestrator looks after them · the supervisor starts and restarts them</span></div>
      <div className="op-tier">
        <h3 className="op-tier-name">Category workers <span>{workers.length} registered, {view.cast.counts.workersWorking} working</span></h3>
        {workers.length === 0
          ? <p className="op-subs-none">This project has no Tools\otto_categories.json, so no worker is registered.</p>
          : <div className="op-row op-row-workers">
              {workers.map((w) => (
                <div key={w.id} className="op-branch">
                  <NodeButton node={w} selected={selected === w.id} onSelect={onSelect} />
                  <Subagents subs={subsOf(w.id)} selected={selected} onSelect={onSelect} none="No subagent." />
                </div>
              ))}
            </div>}
      </div>
      <Legend />
    </div>
  );
}
