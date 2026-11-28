// Typed-enough API client. CSRF token comes from /api/bootstrap (same-origin only).

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

let csrf = '';
export function setCsrf(t: string) { csrf = t; }

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-PROJECT-CSRF': csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const e = (data as { error?: { code: string; message: string; details?: unknown } })?.error;
    throw new ApiError(res.status, e?.code ?? 'http', e?.message ?? `HTTP ${res.status}`, e?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => req<T>('GET', url),
  post: <T>(url: string, body: unknown = {}) => req<T>('POST', url, body),
  put: <T>(url: string, body: unknown) => req<T>('PUT', url, body),
  patch: <T>(url: string, body: unknown) => req<T>('PATCH', url, body),
  del: <T>(url: string) => req<T>('DELETE', url),
};

export function qs(params: Record<string, string | number | boolean | null | undefined | string[]>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    u.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : '';
}

// ---------------------------------------------------------------- live stream (SSE)

type Handler = (data: any) => void;
const handlers = new Map<string, Set<Handler>>();
let source: EventSource | null = null;
export type LiveState = { state: 'connecting' | 'live' | 'reconnecting' | 'offline'; lastHeartbeat: number | null; since: number };
let live: LiveState = { state: 'connecting', lastHeartbeat: null, since: Date.now() };
const liveListeners = new Set<(s: LiveState) => void>();
const setLive = (s: Partial<LiveState>) => { live = { ...live, ...s }; liveListeners.forEach((l) => l(live)); };

const CHANNELS = ['event', 'source', 'lock', 'notification', 'app', 'git', 'journal', 'board', 'decision', 'action', 'system', 'ingest', 'otto', 'heartbeat'];

export function connectLive(): void {
  if (source) return;
  source = new EventSource('/api/stream');
  source.onopen = () => setLive({ state: 'live', lastHeartbeat: Date.now(), since: Date.now() });
  source.onerror = () => setLive({ state: source?.readyState === EventSource.CLOSED ? 'offline' : 'reconnecting' });
  for (const ch of CHANNELS) {
    source.addEventListener(ch, (e) => {
      if (ch === 'heartbeat') { setLive({ state: 'live', lastHeartbeat: Date.now() }); return; }
      let data: unknown = null;
      try { data = JSON.parse((e as MessageEvent).data); } catch { return; }
      handlers.get(ch)?.forEach((h) => h(data));
      handlers.get('*')?.forEach((h) => h({ channel: ch, data }));
    });
  }
  // a stream with no heartbeat for 40 s is not "live", whatever the socket says
  setInterval(() => { if (live.state === 'live' && live.lastHeartbeat && Date.now() - live.lastHeartbeat > 40_000) setLive({ state: 'reconnecting' }); }, 5000);
}

export function onLive(channel: string, h: Handler): () => void {
  let set = handlers.get(channel);
  if (!set) { set = new Set(); handlers.set(channel, set); }
  set.add(h);
  return () => set!.delete(h);
}
export function onLiveState(l: (s: LiveState) => void): () => void { liveListeners.add(l); l(live); return () => liveListeners.delete(l); }
