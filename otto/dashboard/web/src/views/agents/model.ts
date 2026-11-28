import { TIMING } from './motion';

export interface Session { id: string; slug: string; cwd: string | null; title: string | null; started_at: string | null; last_at: string | null; entrypoint: string | null; version: string | null; model: string | null; user_turns: number; assistant_msgs: number; tool_calls: number; tool_errors: number; sidechain_msgs: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_create_tokens: number; relevant: number; relevance: string; first_prompt: string | null; last_text: string | null; commands: number; bytes: number }
export interface LockItem { key: string; kind: string; name: string | null; path: string | null; holder: string | null; why: string | null; taken: string | null; ageMin: number | null; stale: boolean }
export interface Lane { lane: string; limit: string; active: number; holders: string[]; violation: string | null; basis: string }
export interface LiveProc { pid: number; sessionId: string; name: string; alive: boolean; startedAt: string; lastWrite: string | null; entrypoint: string; kind: string }
export interface AgentsData { sessions: Session[]; live: LiveProc[]; locks: { items: LockItem[]; history: Array<Record<string, any>>; staleMinutes: number; editorSession: Record<string, string> | null }; scheduled: Array<{ name: string; state: string; next: string | null; last: string | null; result: string | null }>; hooksInstalled: boolean; sessionMode: string; lanes: Lane[] }

/** Only states the evidence supports: a live process that wrote recently, a live process that did not, a live
 *  process with no transcript write seen, and a session with no process. */
export type AgentState = 'working' | 'idle' | 'unobserved' | 'ended';

export interface Agent {
  id: string;
  name: string; // documents-58 style process name, or the short id
  title: string;
  state: AgentState;
  pid: number | null;
  lastAt: string | null;
  session: Session | null;
  /** 0..1 deterministic seed from the id: the body's geometry is a function of identity, not random */
  seed: number;
  /** 0..1 how much it has done (log output tokens) */
  mass: number;
  /** 0..1 share of tool calls that errored */
  fault: number;
}

export function hash01(s: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 100000) / 100000;
}

export const STATE_LABEL: Record<AgentState, string> = { working: 'working', idle: 'idle', unobserved: 'no writes seen', ended: 'ended' };

function stateOf(p: LiveProc | undefined, now: number): AgentState {
  if (!p || !p.alive) return 'ended';
  if (!p.lastWrite) return 'unobserved';
  return now - Date.parse(p.lastWrite) < TIMING.workingMs ? 'working' : 'idle';
}

/** Live processes first (most recent write first), then the focused archived session if it is not live. */
export function deriveAgents(data: AgentsData, focusId: string | null, now = Date.now()): Agent[] {
  const byId = new Map(data.sessions.map((s) => [s.id, s]));
  const make = (id: string, p?: LiveProc): Agent => {
    const s = byId.get(id) ?? null;
    const lastAt = p?.lastWrite ?? s?.last_at ?? null;
    return {
      id, pid: p?.alive ? p.pid : null, session: s, lastAt,
      name: p?.name ?? id.slice(0, 8),
      title: s?.title ?? s?.first_prompt?.slice(0, 80) ?? p?.name ?? id.slice(0, 8),
      state: stateOf(p, now),
      seed: hash01(id),
      mass: s ? Math.min(1, Math.log10(1 + s.output_tokens) / 6) : 0.15,
      fault: s && s.tool_calls ? Math.min(1, (s.tool_errors / s.tool_calls) * 2.5) : 0,
    };
  };
  const rank = (a: Agent) => ({ working: 0, idle: 1, unobserved: 2, ended: 3 })[a.state];
  const live = data.live.filter((p) => p.alive).map((p) => make(p.sessionId, p))
    .sort((a, b) => rank(a) - rank(b) || Date.parse(b.lastAt ?? '0') - Date.parse(a.lastAt ?? '0'));
  if (focusId && !live.some((a) => a.id === focusId) && byId.has(focusId)) live.push(make(focusId));
  return live;
}
