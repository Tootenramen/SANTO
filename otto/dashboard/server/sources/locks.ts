import { readdirSync, readFileSync, existsSync, watch, statSync, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { Adapter, AppContext } from '../core/ctx.ts';
import { nowIso, pj } from '../db/db.ts';
import { bus } from '../core/bus.ts';
import { sha256 } from '../core/hash.ts';

// otto_lock.sh state reader. READ-ONLY: this adapter never writes into .otto_locks.

export interface LockRecord { key: string; kind: 'lock' | 'claim'; name: string | null; path: string | null; holder: string | null; why: string | null; epoch: number | null; taken: string | null }

export function parseKv(text: string): Record<string, string> {
  const o: Record<string, string> = {};
  for (const l of text.split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0) o[l.slice(0, i)] = l.slice(i + 1); }
  return o;
}

export function readLockDir(dir: string): { records: LockRecord[]; editorSession: Record<string, string> | null; brokenLog: string } {
  const records: LockRecord[] = [];
  if (!existsSync(dir)) return { records, editorSession: null, brokenLog: '' };
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.lock')) continue;
    const kv = safeKv(join(dir, f));
    if (!kv) continue;
    records.push({ key: `lock:${f.slice(0, -5)}`, kind: 'lock', name: f.slice(0, -5), path: null, holder: kv.holder ?? null, why: kv.why ?? null, epoch: kv.epoch ? +kv.epoch : null, taken: kv.taken ?? null });
  }
  const co = join(dir, 'checkouts');
  if (existsSync(co)) for (const f of readdirSync(co)) {
    if (!f.endsWith('.claim')) continue;
    const kv = safeKv(join(co, f));
    if (!kv) continue;
    const path = kv.path ?? f.slice(0, -6).replace(/__/g, '/');
    records.push({ key: `claim:${path}`, kind: 'claim', name: null, path, holder: kv.holder ?? null, why: kv.why ?? null, epoch: kv.epoch ? +kv.epoch : null, taken: kv.taken ?? null });
  }
  const es = join(dir, 'editor_session');
  const brokenPath = join(dir, 'broken.log');
  return { records, editorSession: existsSync(es) ? safeKv(es) : null, brokenLog: existsSync(brokenPath) ? readFileSync(brokenPath, 'utf8') : '' };
}

function safeKv(p: string): Record<string, string> | null {
  // a lock file mid-write may be empty; the next poll will see it whole
  try { const t = readFileSync(p, 'utf8'); return t.trim() ? parseKv(t) : null; } catch { return null; }
}

export class LockSource implements Adapter {
  id = 'locks';
  private dir: string;
  private timer: NodeJS.Timeout | null = null;
  private watcher: FSWatcher | null = null;
  editorSession: Record<string, string> | null = null;
  current: LockRecord[] = [];
  private lastSig = '';
  private lastFull = 0;

  private ctx: AppContext;
  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.dir = join(ctx.config.project.root, '.otto_locks');
    ctx.sources.register('locks', 'locks', 'otto_lock.sh (locks & checkouts)',
      'Reads .otto_locks/ only; never writes. Take times come from the lock file (epoch); release times are when Mission Control noticed the file vanish (watcher, 5 s fallback poll) - releases that happened while the app was stopped are marked INFERRED.');
  }

  async start(): Promise<void> {
    this.poll(true);
    try { this.watcher = watch(this.dir, { recursive: true }, () => this.poll(false)); this.watcher.on('error', () => {}); } catch { /* dir may not exist yet */ }
    this.timer = setInterval(() => this.poll(false), 5000); // the .otto_locks watcher reacts immediately; this is a fallback
  }
  async stop(): Promise<void> { if (this.timer) clearInterval(this.timer); this.watcher?.close(); }

  poll(initial: boolean): void {
    try {
      if (!existsSync(this.ctx.config.project.root)) { this.ctx.sources.set('locks', 'disconnected', 'Project root missing'); return; }
      // nothing changed on disk: skip the parse, but still re-check staleness once a minute
      const sig = dirSignature(this.dir);
      if (!initial && sig === this.lastSig && Date.now() - this.lastFull < 60_000) return;
      this.lastSig = sig;
      this.lastFull = Date.now();
      const { records, editorSession, brokenLog } = readLockDir(this.dir);
      this.editorSession = editorSession;
      const now = Date.now();
      const staleMs = this.ctx.config.system.lockStaleMin * 60_000;
      const active = new Map(this.ctx.db.all<Record<string, unknown>>('SELECT * FROM locks WHERE active = 1').map((r) => [String(r.key), r]));
      let changed = false;
      for (const r of records) {
        const prev = active.get(r.key);
        const takenIso = r.epoch ? new Date(r.epoch * 1000).toISOString() : nowIso();
        if (!prev || Number(prev.epoch) !== r.epoch || prev.holder !== r.holder) {
          if (prev) this.release(prev, 'replaced', false);
          this.ctx.db.run(`INSERT OR REPLACE INTO locks (key, kind, name, path, holder, why, epoch, taken, first_seen, last_seen, released_at, stale_notified, active)
            VALUES (?,?,?,?,?,?,?,?,?,?,NULL,0,1)`, r.key, r.kind, r.name, r.path, r.holder, r.why, r.epoch, r.taken, nowIso(), nowIso());
          this.ctx.events.emit({
            source: 'locks', sourceEventId: `${r.key}:${r.epoch}:${r.holder}:take`, type: r.kind === 'lock' ? 'lock.taken' : 'lock.checkout',
            occurredAt: takenIso, actor: r.holder, title: r.kind === 'lock' ? `${r.holder} took the ${r.name} lock` : `${r.holder} checked out ${r.path}`,
            summary: r.why, severity: 'notice', status: 'active', provenance: 'OBSERVED', workstream: r.path ? this.ctx.workstreamFor(r.path) : 'Concurrency',
            payload: r, ref: { file: join(this.dir, r.kind === 'lock' ? `${r.name}.lock` : `checkouts/${r.path!.replace(/\//g, '__')}.claim`) }, quiet: false,
          });
          changed = true;
        } else {
          this.ctx.db.run('UPDATE locks SET last_seen = ? WHERE key = ?', nowIso(), r.key);
        }
        if (r.epoch && now - r.epoch * 1000 >= staleMs) {
          const row = this.ctx.db.get<{ stale_notified: number }>('SELECT stale_notified FROM locks WHERE key = ?', r.key);
          if (row && !row.stale_notified) {
            this.ctx.db.run('UPDATE locks SET stale_notified = 1 WHERE key = ?', r.key);
            const ageMin = Math.floor((now - r.epoch * 1000) / 60000);
            this.ctx.events.emit({
              source: 'locks', sourceEventId: `${r.key}:${r.epoch}:stale`, type: 'lock.stale', occurredAt: new Date(r.epoch * 1000 + staleMs).toISOString(),
              actor: r.holder, title: `STALE: ${r.kind === 'lock' ? r.name + ' lock' : r.path} held by ${r.holder} for ${ageMin} min`,
              summary: `Older than ${this.ctx.config.system.lockStaleMin} min (otto_lock.sh STALE_MIN). Verify nothing is running before anyone breaks it.`,
              severity: 'warning', status: 'stale', provenance: 'OBSERVED', payload: { ...r, ageMin }, workstream: 'Concurrency',
            });
            changed = true;
          }
        }
      }
      const seen = new Set(records.map((r) => r.key));
      for (const [key, prev] of active) if (!seen.has(key)) { this.release(prev, initial ? 'offline' : 'observed', true); changed = true; }
      this.parseBroken(brokenLog);
      this.current = records;
      this.ctx.sources.success('locks', `${records.filter((r) => r.kind === 'lock').length} lock(s), ${records.filter((r) => r.kind === 'claim').length} checkout(s)`, records.length);
      if (changed) bus.publish('lock', this.snapshot());
    } catch (e) {
      this.ctx.sources.set('locks', 'error', null, (e as Error).message);
    }
  }

  private release(prev: Record<string, unknown>, how: 'observed' | 'offline' | 'replaced', emit: boolean): void {
    const at = how === 'offline' ? String(prev.last_seen) : nowIso();
    this.ctx.db.run('UPDATE locks SET active = 0, released_at = ? WHERE key = ?', at, String(prev.key));
    if (!emit) return;
    const isLock = prev.kind === 'lock';
    this.ctx.events.emit({
      source: 'locks', sourceEventId: `${prev.key}:${prev.epoch}:${prev.holder}:release`, type: isLock ? 'lock.released' : 'lock.checkin', occurredAt: at,
      actor: String(prev.holder ?? ''), title: isLock ? `${prev.holder} released the ${prev.name} lock` : `${prev.holder} checked in ${prev.path}`,
      summary: how === 'offline' ? 'Released while Mission Control was not running - exact time unknown (last seen held at this time).' : `Held ${Math.round((Date.now() - Number(prev.epoch) * 1000) / 60000)} min.`,
      severity: 'info', status: 'completed', provenance: how === 'offline' ? 'INFERRED' : 'OBSERVED', confidence: how === 'offline' ? 0.6 : 1,
      payload: { key: prev.key, holder: prev.holder, path: prev.path, name: prev.name, epoch: prev.epoch, how }, workstream: prev.path ? this.ctx.workstreamFor(String(prev.path)) : 'Concurrency',
    });
  }

  private parseBroken(text: string): void {
    if (!text) return;
    for (const block of text.split(/^--\s*$/m)) {
      const kv = parseKv(block);
      if (!kv.broken) continue;
      const id = sha256(block.trim()).slice(0, 24);
      const d = new Date(kv.broken.replace(' ', 'T'));
      this.ctx.events.emit({
        source: 'locks', sourceEventId: `broken:${id}`, type: 'lock.broken', occurredAt: isNaN(d.getTime()) ? nowIso() : d.toISOString(),
        actor: null, title: `Lock broken: ${kv.lock ?? kv.path} (was ${kv.holder})`, summary: `Reason: ${kv.reason ?? 'unspecified'}`,
        severity: 'warning', status: 'completed', provenance: 'OBSERVED', payload: kv, ref: { file: join(this.dir, 'broken.log') },
      });
    }
  }

  snapshot() {
    const now = Date.now();
    const staleMs = this.ctx.config.system.lockStaleMin * 60_000;
    return {
      at: nowIso(),
      staleMinutes: this.ctx.config.system.lockStaleMin,
      editorSession: this.editorSession,
      items: this.current.map((r) => ({ ...r, ageMin: r.epoch ? Math.floor((now - r.epoch * 1000) / 60000) : null, stale: !!r.epoch && now - r.epoch * 1000 >= staleMs })),
      history: this.ctx.db.all('SELECT * FROM locks ORDER BY COALESCE(released_at, last_seen) DESC LIMIT 100'),
    };
  }
}

/** Cheap change signature for .otto_locks (names, sizes, mtimes), without reading any file. */
export function dirSignature(dir: string): string {
  const part = (d: string) => { try { return readdirSync(d).map((f) => { try { const s = statSync(join(d, f)); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return f; } }).join('|'); } catch { return ''; } };
  return `${part(dir)}#${part(join(dir, 'checkouts'))}`;
}

export function lockDirMtime(root: string): number | null {
  try { return statSync(join(root, '.otto_locks')).mtimeMs; } catch { return null; }
}
export { pj };
