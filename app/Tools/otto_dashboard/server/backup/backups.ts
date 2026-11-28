import { existsSync, mkdirSync, readdirSync, statSync, copyFileSync, renameSync, writeFileSync, readFileSync, rmSync, cpSync } from 'node:fs';
import { join, basename } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../core/ctx.ts';
import { sha256File } from '../core/hash.ts';
import { nowIso } from '../db/db.ts';
import { log } from '../core/log.ts';

// App-database backups. Only the app's OWN data is ever copied or deleted here - never project files,
// Z: evidence, git history, memory files or archives.

const COUNT_TABLES = ['events', 'journal', 'journal_revisions', 'decisions', 'decision_answers', 'card_meta', 'card_history', 'artifacts', 'sessions', 'memory_revisions', 'audit_log', 'commits'];

export interface BackupInfo { id: string; file: string; at: string; bytes: number; sha256: string; counts: Record<string, number>; schema: number; attachments: number }

export class Backups {
  dir: string;
  private ctx: AppContext;
  constructor(ctx: AppContext) { this.ctx = ctx; this.dir = join(ctx.dataDir, 'backups'); mkdirSync(this.dir, { recursive: true }); }

  async create(reason = 'manual'): Promise<BackupInfo> {
    const stamp = nowIso().replace(/[:.]/g, '-');
    const file = join(this.dir, `mc-${stamp}.sqlite`);
    this.ctx.db.raw.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const att = join(this.ctx.dataDir, 'attachments');
    let attachments = 0;
    if (existsSync(att) && readdirSync(att).length) {
      cpSync(att, join(this.dir, `mc-${stamp}-attachments`), { recursive: true });
      attachments = readdirSync(att).length;
    }
    const info = inspectBackup(file);
    const manifest: BackupInfo = { id: basename(file, '.sqlite'), file, at: nowIso(), bytes: statSync(file).size, sha256: await sha256File(file), counts: info.counts, schema: info.schema, attachments };
    writeFileSync(file.replace(/\.sqlite$/, '.json'), JSON.stringify({ ...manifest, reason }, null, 2));
    this.prune();
    log.info(`backup created ${file} (${manifest.bytes} bytes)`);
    return manifest;
  }

  list(): BackupInfo[] {
    return readdirSync(this.dir).filter((f) => /^mc-.*\.json$/.test(f)).map((f) => { try { return JSON.parse(readFileSync(join(this.dir, f), 'utf8')) as BackupInfo; } catch { return null; } })
      .filter((x): x is BackupInfo => !!x).sort((a, b) => b.at.localeCompare(a.at));
  }

  prune(): string[] {
    const keep = this.ctx.config.retention.backupsKeep;
    const removed: string[] = [];
    for (const b of this.list().slice(keep)) { removed.push(b.id); this.deleteBackup(b.id); }
    return removed;
  }

  deleteBackup(id: string): void {
    if (!/^mc-[\w-]+$/.test(id)) throw new Error('invalid backup id');
    for (const ext of ['.sqlite', '.json']) { const p = join(this.dir, id + ext); if (existsSync(p)) rmSync(p); }
    const a = join(this.dir, `${id}-attachments`);
    if (existsSync(a)) rmSync(a, { recursive: true });
  }

  /** Verify a backup and schedule it: the swap happens at next start, before the database is opened. */
  scheduleRestore(id: string): { ok: boolean; counts: Record<string, number>; schema: number } {
    if (!/^mc-[\w-]+$/.test(id)) throw new Error('invalid backup id');
    const file = join(this.dir, `${id}.sqlite`);
    if (!existsSync(file)) throw new Error('backup not found');
    const info = inspectBackup(file);
    if (!info.ok) throw new Error(`backup failed integrity_check: ${info.integrity}`);
    writeFileSync(join(this.ctx.dataDir, 'restore-pending.json'), JSON.stringify({ id, file, dbFile: this.ctx.db.path, at: nowIso() }));
    return { ok: true, counts: info.counts, schema: info.schema };
  }
}

export function inspectBackup(file: string): { ok: boolean; integrity: string; counts: Record<string, number>; schema: number } {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = String((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check);
    const counts: Record<string, number> = {};
    for (const t of COUNT_TABLES) { try { counts[t] = Number((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n); } catch { counts[t] = -1; } }
    let schema = 0;
    try { schema = Number((db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number }).v); } catch { /* none */ }
    return { ok: integrity === 'ok', integrity, counts, schema };
  } finally { db.close(); }
}

/** Called at boot before the DB is opened. Keeps the replaced database as *.pre-restore. */
export function applyPendingRestore(dataDir: string, dbFile: string): string | null {
  const p = join(dataDir, 'restore-pending.json');
  if (!existsSync(p)) return null;
  const req = JSON.parse(readFileSync(p, 'utf8')) as { id: string; file: string };
  if (!existsSync(req.file)) { renameSync(p, p + '.failed'); return null; }
  const stamp = nowIso().replace(/[:.]/g, '-');
  if (existsSync(dbFile)) copyFileSync(dbFile, `${dbFile}.pre-restore-${stamp}`);
  for (const ext of ['-wal', '-shm']) if (existsSync(dbFile + ext)) rmSync(dbFile + ext);
  copyFileSync(req.file, dbFile);
  const att = req.file.replace(/\.sqlite$/, '-attachments');
  if (existsSync(att)) cpSync(att, join(dataDir, 'attachments'), { recursive: true });
  renameSync(p, join(dataDir, `restore-done-${stamp}.json`));
  return req.id;
}
