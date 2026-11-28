import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { copyFileSync, existsSync } from 'node:fs';
import { MIGRATIONS } from './migrations.ts';

export type Row = Record<string, SQLInputValue>;

export class Db {
  readonly raw: DatabaseSync;
  readonly path: string;
  private stmts = new Map<string, ReturnType<DatabaseSync['prepare']>>();

  constructor(path: string) {
    this.path = path;
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;');
  }

  prepare(sql: string) {
    let s = this.stmts.get(sql);
    if (!s) { s = this.raw.prepare(sql); this.stmts.set(sql, s); }
    return s;
  }

  all<T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.prepare(sql).all(...params) as T[];
  }
  get<T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.prepare(sql).get(...params) as T | undefined;
  }
  run(sql: string, ...params: SQLInputValue[]) {
    return this.prepare(sql).run(...params);
  }

  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.raw.exec('COMMIT'); return r; }
    catch (e) { try { this.raw.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
  }

  version(): number {
    this.raw.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL, name TEXT, applied_at TEXT)');
    const r = this.get<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_version');
    return r?.v ?? 0;
  }

  /** Apply pending migrations. Copies the DB aside first; each migration is atomic. */
  migrate(): { from: number; to: number; backup?: string } {
    const from = this.version();
    const pending = MIGRATIONS.filter((m) => m.version > from).sort((a, b) => a.version - b.version);
    if (!pending.length) return { from, to: from };
    let backup: string | undefined;
    if (from > 0 && existsSync(this.path)) {
      this.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      backup = `${this.path}.pre-v${pending[pending.length - 1].version}.bak`;
      copyFileSync(this.path, backup);
    }
    for (const m of pending) {
      this.tx(() => {
        this.raw.exec(m.sql);
        this.run('INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?)', m.version, m.name, new Date().toISOString());
      });
    }
    return { from, to: pending[pending.length - 1].version, backup };
  }

  close(): void {
    try { this.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
    this.stmts.clear();
    this.raw.close();
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function j(v: unknown): string | null {
  return v === undefined || v === null ? null : JSON.stringify(v);
}

export function pj<T = unknown>(s: unknown, fallback: T): T {
  if (typeof s !== 'string' || !s) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
}
