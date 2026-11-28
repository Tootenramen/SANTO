// What /api/operation and /api/operation/summary return (server/sources/operation.ts).

export type NodeKind = 'cd' | 'orchestrator' | 'worker' | 'subagent' | 'probe' | 'chat';
export type NodeState = 'you' | 'working' | 'quiet' | 'finished' | 'closed' | 'off' | 'resting' | 'waiting' | 'trouble' | 'idle';

export interface Held { kind: 'lock' | 'checkout'; what: string; why: string | null; ageMin: number | null; stale: boolean }
export interface CommitRef { hash: string; at: string | null; subject: string; basis: string }

export interface CastNode {
  id: string; kind: NodeKind; parent: string | null; group: string | null;
  name: string; who: string; state: NodeState; stateLabel: string; doing: string;
  lastActivityAt: string | null;
  context: { pct: number | null; tokens: number | null; basis: string };
  held: Held[]; heldNote: string;
  lastCommit: CommitRef | null; commitNote: string;
  lastSaid: string | null;
  facts: Array<{ label: string; value: string; time?: string | null }>;
  workerId: string | null;
}

export interface WorkflowRun {
  id: string; name: string | null; summary: string | null; status: string | null; agentCount: number | null; started: number; finished: number;
  durationMs: number | null; totalTokens: number | null; totalToolCalls: number | null; phases: string[];
}
export interface ChatGroup { node: CastNode; subagents: CastNode[]; workflows: WorkflowRun[]; folder: string; sessionId: string; transcript: string }

export interface Machine {
  on: boolean; markerPresent: boolean; markerPath: string;
  supervisor: { running: boolean; known: boolean; at: string | null; ageSec: number | null; pid: number | null; mode: string | null; intervalSec: number | null; staleAfterSec: number | null };
  sentence: string; watchedProcesses: number; watchLabel: string; buildRunning: boolean;
}
export interface Category { id: string; label: string; agent: string | null; sentence: string; state: NodeState; stateLabel: string; nodeId: string; lastActivityAt: string | null }
export interface CastCounts { orchestratorChats: number; workers: number; workersWorking: number; subagents: number; subagentsWorking: number; probes: number; otherChats: number }

export interface TimelineEntry { at: string; source: 'history' | 'cycle' | 'commit'; kind: string; category: string | null; text: string; meaning: string; ref: string | null }
export interface SwitchEntry { state: 'on' | 'off' | 'unknown'; at: string | null; by: string | null }
export interface GuardRefusal { at: string; who: string; tool: string; reason: string; bySubagent: boolean }
export interface CdItem { id: string; title: string; yourCall: string | null; recommendation: string | null; body: string; line: number; group: string | null; closed: boolean; aboutTheMachine: boolean }
export interface ProofFile { tool: string; passed: number; failed: number; at: string | null; failing: string[]; file: string }

export interface OperationView {
  at: string;
  machine: Machine;
  categories: Category[];
  cast: { nodes: CastNode[]; orchestrators: ChatGroup[]; probes: ChatGroup[]; others: ChatGroup[]; counts: CastCounts };
  timeline: TimelineEntry[];
  switch: { record: { global: SwitchEntry | null; categories: Array<SwitchEntry & { id: string }>; restored: Array<{ what: string; at: string | null }> } | null; file: string; explain: { global: string } };
  trouble: {
    problems: string[];
    quarantines: Array<{ category: string; at: string | null; reason: string; by: string | null }>;
    incidents: Array<{ folder: string; category: string | null; at: string | null; why: string | null; files: string[] }>;
    guard: Array<{ category: string; total: number; bySubagents: number; recent: GuardRefusal[]; file: string }>;
    guardErrors: { total: number; recent: Array<{ at: string; category: string; error: string }>; file: string };
    count: number;
  };
  waiting: { heading: string | null; items: CdItem[]; open: number; aboutTheMachine: number; others: number; closed: number; file: string };
  proof: {
    selfcheck: ProofFile | null; supervisorTest: ProofFile | null;
    persistence: { level: 0 | 1 | 2 | 3; rebootObserved: boolean; levels: Array<{ level: number; what: string; result: string; proven: boolean }>; statement: string; file: string | null };
    dir: string;
  };
}

export interface OperationSummary {
  at: string; machine: Machine; categories: Category[];
  waiting: { open: number; aboutTheMachine: number; others: number };
  trouble: number; cast: CastCounts; configured: boolean; warming: boolean;
}

/** "12 s", "4 min", "3 h": how old a status is, said the way a person would. */
export function span(sec: number | null | undefined): string {
  if (sec == null) return 'an unknown time';
  if (sec < 90) return `${Math.max(0, Math.round(sec))} s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  if (sec < 129_600) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86_400)} days`;
}

export const tokens = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000).toLocaleString('en-US')},000` : String(n));
