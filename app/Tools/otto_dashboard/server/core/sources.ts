import type { Db } from '../db/db.ts';
import { nowIso, j, pj } from '../db/db.ts';
import { bus } from './bus.ts';
import { log } from './log.ts';

export type SourceState = 'connected' | 'disconnected' | 'stale' | 'unmounted' | 'unsupported' | 'permission_denied' | 'error' | 'starting' | 'disabled';

export interface SourceInfo {
  id: string; kind: string; label: string; state: SourceState; detail: string | null; lastSuccessAt: string | null;
  lastAttemptAt: string | null; lastError: string | null; items: number; coverage: unknown; limitations: string | null;
}

export class SourceRegistry {
  private db: Db;
  constructor(db: Db) { this.db = db; }

  register(id: string, kind: string, label: string, limitations: string): void {
    this.db.run(`INSERT INTO sources (id, kind, label, state, limitations) VALUES (?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, label = excluded.label, limitations = excluded.limitations`, id, kind, label, 'starting', limitations);
  }

  private memo = new Map<string, { state: string; detail: string | null; at: number; items?: string }>();

  set(id: string, state: SourceState, detail?: string | null, error?: string | null): void {
    // polling adapters report every few seconds: skip identical writes (refresh the timestamp every 30 s)
    const m = this.memo.get(id);
    if (m && m.state === state && m.detail === (detail ?? null) && !error && Date.now() - m.at < 30_000) return;
    this.memo.set(id, { ...(m ?? {}), state, detail: detail ?? null, at: Date.now() });
    const prev = this.db.get<{ state: string }>('SELECT state FROM sources WHERE id = ?', id);
    const now = nowIso();
    const ok = state === 'connected';
    this.db.run(`UPDATE sources SET state = ?, detail = ?, last_attempt_at = ?, last_error = CASE WHEN ? THEN last_error ELSE ? END,
      last_success_at = CASE WHEN ? THEN ? ELSE last_success_at END WHERE id = ?`,
      state, detail ?? null, now, ok ? 1 : 0, error ?? null, ok ? 1 : 0, now, id);
    if (prev?.state !== state) {
      if (state === 'error') log.warn(`source ${id} -> ${state}: ${error ?? detail ?? ''}`);
      bus.publish('source', this.get(id));
    }
  }

  success(id: string, detail?: string, items?: number, coverage?: unknown): void {
    this.set(id, 'connected', detail);
    if (items !== undefined || coverage !== undefined) {
      const key = JSON.stringify([items, coverage]);
      const m = this.memo.get(id);
      if (m?.items === key) return;
      if (m) m.items = key;
      this.db.run('UPDATE sources SET items = COALESCE(?, items), coverage_json = COALESCE(?, coverage_json) WHERE id = ?', items ?? null, j(coverage), id);
    }
  }

  get(id: string): SourceInfo | undefined {
    const r = this.db.get<Record<string, unknown>>('SELECT * FROM sources WHERE id = ?', id);
    return r ? rowToInfo(r) : undefined;
  }

  list(): SourceInfo[] {
    return this.db.all<Record<string, unknown>>('SELECT * FROM sources ORDER BY kind, id').map(rowToInfo);
  }
}

function rowToInfo(r: Record<string, unknown>): SourceInfo {
  return {
    id: String(r.id), kind: String(r.kind), label: String(r.label), state: r.state as SourceState, detail: (r.detail as string) ?? null,
    lastSuccessAt: (r.last_success_at as string) ?? null, lastAttemptAt: (r.last_attempt_at as string) ?? null,
    lastError: (r.last_error as string) ?? null, items: Number(r.items ?? 0), coverage: pj(r.coverage_json, null),
    limitations: (r.limitations as string) ?? null,
  };
}

/** Retry wrapper with exponential backoff and a cap. Never throws; reports into the registry. */
export async function withRetry<T>(fn: () => Promise<T>, opts: { attempts?: number; baseMs?: number; onError?: (e: unknown, n: number) => void } = {}): Promise<T | undefined> {
  const attempts = opts.attempts ?? 4;
  for (let n = 1; n <= attempts; n++) {
    try { return await fn(); } catch (e) {
      opts.onError?.(e, n);
      if (n === attempts) return undefined;
      await new Promise((r) => setTimeout(r, (opts.baseMs ?? 250) * 2 ** (n - 1)));
    }
  }
  return undefined;
}
