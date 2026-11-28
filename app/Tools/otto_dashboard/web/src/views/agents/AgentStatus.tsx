import { STATE_LABEL, type AgentState } from './model';

/** State mark. Each state has its own rhythm (CSS: .ag-dot[data-state]) and always a text label for AT. */
export function AgentStatus({ state, label }: { state: AgentState; label?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 shrink-0">
      <span className="ag-dot" data-state={state} aria-hidden />
      {label ? <span className="ag-state-text">{STATE_LABEL[state]}</span> : <span className="sr-only">{STATE_LABEL[state]}</span>}
    </span>
  );
}
