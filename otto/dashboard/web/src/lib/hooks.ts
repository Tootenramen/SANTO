import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, onLive, onLiveState, type LiveState } from './api';

// ---------------------------------------------------------------- hash router: #/view?params
function readHash() {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [path, q = ''] = h.split('?');
  return { view: path || 'overview', params: new URLSearchParams(q) };
}
const routeListeners = new Set<() => void>();
window.addEventListener('hashchange', () => routeListeners.forEach((l) => l()));
let cached = { key: '', value: readHash() };
export function useRoute() {
  return useSyncExternalStore(
    (l) => { routeListeners.add(l); return () => routeListeners.delete(l); },
    () => { if (cached.key !== window.location.hash) cached = { key: window.location.hash, value: readHash() }; return cached.value; },
  );
}
export function navigate(to: string) { if (window.location.hash !== to) window.location.hash = to; }
export function setParam(key: string, value: string | null) {
  const { view, params } = readHash();
  if (value === null) params.delete(key); else params.set(key, value);
  const q = params.toString();
  navigate(`#/${view}${q ? `?${q}` : ''}`);
}

// ---------------------------------------------------------------- data fetching with live refresh
export function useApi<T>(url: string | null, opts: { refreshOn?: string[]; intervalMs?: number; debounceMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(!!url);
  const urlRef = useRef(url);
  urlRef.current = url;
  const load = useCallback(async () => {
    const u = urlRef.current;
    if (!u) return;
    try { const d = await api.get<T>(u); if (urlRef.current === u) { setData(d); setError(null); } }
    catch (e) { if (urlRef.current === u) setError(e as Error); }
    finally { if (urlRef.current === u) setLoading(false); }
  }, []);
  useEffect(() => { setLoading(true); setData(null); void load(); }, [url, load]);
  useEffect(() => {
    if (!opts.refreshOn?.length) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const offs = opts.refreshOn.map((ch) => onLive(ch, () => { if (t) clearTimeout(t); t = setTimeout(() => void load(), opts.debounceMs ?? 600); }));
    return () => { offs.forEach((o) => o()); if (t) clearTimeout(t); };
  }, [load, (opts.refreshOn ?? []).join(','), opts.debounceMs]);
  useEffect(() => {
    if (!opts.intervalMs) return;
    const i = setInterval(() => void load(), opts.intervalMs);
    return () => clearInterval(i);
  }, [load, opts.intervalMs]);
  return { data, error, loading, reload: load, setData };
}

export function useLiveState(): LiveState {
  const [s, setS] = useState<LiveState>({ state: 'connecting', lastHeartbeat: null, since: Date.now() });
  useEffect(() => onLiveState(setS), []);
  return s;
}

export function useNow(ms = 30_000): number {
  const [n, setN] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setN(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return n;
}

export function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : initial; } catch { return initial; } });
  const set = useCallback((nv: T) => { setV(nv); try { localStorage.setItem(key, JSON.stringify(nv)); } catch { /* private mode */ } }, [key]);
  return [v, set];
}

export function useHotkey(combo: string, fn: (e: KeyboardEvent) => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const h = (e: KeyboardEvent) => {
      const parts = combo.toLowerCase().split('+');
      const key = parts.pop()!;
      const mod = parts.includes('mod');
      if (mod && !(e.ctrlKey || e.metaKey)) return;
      if (parts.includes('shift') !== e.shiftKey && parts.includes('shift')) return;
      if (e.key.toLowerCase() !== key) return;
      if (!mod) { const t = e.target as HTMLElement; if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return; }
      e.preventDefault();
      fn(e);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [combo, fn, enabled]);
}
