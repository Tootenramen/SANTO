import { watch, promises as fsp, existsSync, readFileSync, type FSWatcher, type Stats } from 'node:fs';
import { join, extname } from 'node:path';
import type { Adapter, AppContext } from '../core/ctx.ts';
import { sha256File } from '../core/hash.ts';
import { parseIgnore, isIgnored, type IgnoreRule } from '../core/glob.ts';
import { isSecretFile } from '../core/redact.ts';
import { nowIso } from '../db/db.ts';
import { log } from '../core/log.ts';

// Project file watcher. Metadata for binaries/Content, content hashes for text. Never opens a file for writing,
// never holds a handle between reads, retries through the editor's atomic saves.

const TEXT_EXT = new Set(['.c', '.cc', '.cpp', '.h', '.hpp', '.cs', '.go', '.java', '.js', '.jsx', '.mjs', '.ts', '.tsx', '.kt', '.py', '.rb', '.rs', '.swift', '.ps1', '.psm1', '.sh', '.bat', '.cmd', '.ini', '.md', '.txt', '.json', '.xml', '.yaml', '.yml', '.toml', '.csv', '.html', '.css', '.sql', '.gitignore', '.gitattributes']);
const TEXT_HASH_MAX = 8 * 1024 * 1024;
const ROOT_FILES_RE = /^(?:[^/]+\.(?:md|ps1|sh|json|toml|yaml|yml)|\.gitignore|\.gitattributes)$/i;

export interface FileChange { rel: string; kind: 'created' | 'modified' | 'deleted'; sha256: string | null; prevSha: string | null; eventId: string }

export class FileSource implements Adapter {
  id = 'files';
  private root: string;
  private watchers: FSWatcher[] = [];
  private rules: IgnoreRule[] = [];
  private pending = new Map<string, NodeJS.Timeout>();
  private listeners: Array<(c: FileChange) => void> = [];
  private metaExt: Set<string>;
  stats = { watchers: 0, eventsSeen: 0, ignored: 0, changes: 0, lastLatencyMs: null as number | null, reconcileMs: 0, files: 0 };
  private retryTimer: NodeJS.Timeout | null = null;

  private ctx: AppContext;
  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.root = ctx.config.project.root;
    this.metaExt = new Set(ctx.config.project.contentMetadataOnly.map((e) => e.toLowerCase()));
    ctx.sources.register('files', 'files', 'Project files',
      'Watches configured subtrees only. Binary content (images, media, archives) is METADATA ONLY (size, mtime, LFS) - never hashed or diffed. Everything in the project .gitignore is excluded. Changes made while the app was stopped are detected at startup and marked INFERRED with the file mtime.');
  }

  onChange(fn: (c: FileChange) => void): void { this.listeners.push(fn); }

  private loadRules(): void {
    const own = this.ctx.config.project.exclude.join('\n');
    const gi = join(this.root, '.gitignore');
    const projectIgnore = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
    // .gitignore excludes Saved/ etc; config adds noise dirs. Order: project rules then ours (ours can't be negated).
    this.rules = [...parseIgnore(projectIgnore), ...parseIgnore(own)];
  }

  excluded(rel: string, isDir = false): boolean {
    if (!rel) return false;
    const p = isDir ? rel + '/' : rel;
    return isIgnored(this.rules, p) || (isDir && isIgnored(this.rules, rel));
  }

  inScope(rel: string): boolean {
    if (ROOT_FILES_RE.test(rel)) return true;
    return this.ctx.config.project.watch.some((w) => rel === w || rel.startsWith(w + '/'));
  }

  async start(): Promise<void> {
    if (!existsSync(this.root)) { this.ctx.sources.set('files', 'disconnected', `Project root not found: ${this.root}`); return; }
    this.loadRules();
    await this.reconcile();
    this.attachWatchers();
  }

  async stop(): Promise<void> {
    for (const w of this.watchers) w.close();
    this.watchers = [];
    for (const t of this.pending.values()) clearTimeout(t);
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  private attachWatchers(): void {
    for (const w of this.watchers) w.close();
    this.watchers = [];
    const onErr = (dir: string) => (e: Error) => {
      log.warn(`watcher error on ${dir}: ${e.message}`);
      this.ctx.sources.set('files', 'error', null, `watcher failed on ${dir}: ${e.message} (retrying in 30 s)`);
      if (!this.retryTimer) this.retryTimer = setTimeout(() => { this.retryTimer = null; this.attachWatchers(); }, 30_000);
    };
    // root (non-recursive) for the authority documents
    try {
      const w = watch(this.root, { recursive: false }, (_t, f) => f && this.queue(String(f).replace(/\\/g, '/')));
      w.on('error', onErr(this.root));
      this.watchers.push(w);
    } catch (e) { log.warn(`root watch failed: ${(e as Error).message}`); }
    for (const d of this.ctx.config.project.watch) {
      const abs = join(this.root, d);
      if (!existsSync(abs)) continue;
      try {
        const w = watch(abs, { recursive: true }, (_t, f) => { if (f) this.queue(`${d}/${String(f).replace(/\\/g, '/')}`); });
        w.on('error', onErr(abs));
        this.watchers.push(w);
      } catch (e) { log.warn(`watch failed ${abs}: ${(e as Error).message}`); }
    }
    this.stats.watchers = this.watchers.length;
    const n = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM file_state WHERE deleted = 0')!.n;
    this.stats.files = n;
    this.ctx.sources.success('files', `${n} files tracked · ${this.watchers.length} watchers`, n);
  }

  private queue(rel: string): void {
    this.stats.eventsSeen++;
    if (!this.inScope(rel) || this.excluded(rel)) { this.stats.ignored++; return; }
    const t = this.pending.get(rel);
    if (t) clearTimeout(t);
    const seenAt = Date.now();
    this.pending.set(rel, setTimeout(() => { this.pending.delete(rel); void this.examine(rel, seenAt); }, 700));
  }

  private async statRetry(abs: string): Promise<Stats | null> {
    for (let n = 0; n < 5; n++) {
      try { return await fsp.stat(abs); } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') { if (n < 2) { await sleep(250); continue; } return null; }
        if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') { await sleep(200 * 2 ** n); continue; }
        throw e;
      }
    }
    return null;
  }

  private async hashRetry(abs: string): Promise<string | null> {
    for (let n = 0; n < 5; n++) {
      try { return await sha256File(abs); } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') return null;
        await sleep(200 * 2 ** n);
      }
    }
    return null;
  }

  classify(rel: string): { kind: string; metadataOnly: boolean; vendor: boolean } {
    const ext = extname(rel).toLowerCase() || (rel.endsWith('.gitignore') ? '.gitignore' : '');
    const vendor = this.ctx.config.project.vendorPrefixes.some((p) => rel.startsWith(p));
    const secret = isSecretFile(rel);
    const metadataOnly = secret || this.metaExt.has(ext) || !TEXT_EXT.has(ext);
    let kind = 'other';
    if (this.metaExt.has(ext)) kind = 'content';
    else if (['.c', '.cc', '.cpp', '.h', '.hpp', '.cs', '.go', '.java', '.js', '.jsx', '.mjs', '.ts', '.tsx', '.kt', '.py', '.rb', '.rs', '.swift', '.sql'].includes(ext)) kind = 'source';
    else if (['.ini', '.toml', '.yaml', '.yml'].includes(ext) || /^config\//i.test(rel)) kind = 'config';
    else if (rel.startsWith('Tools/')) kind = 'tool';
    else if (ext === '.md') kind = 'doc';
    return { kind, metadataOnly, vendor };
  }

  /** Compare the file with its last known state; emit at most one event per real change. */
  async examine(rel: string, seenAt: number, reconcile = false): Promise<void> {
    const abs = join(this.root, rel);
    let st: Stats | null;
    try { st = await this.statRetry(abs); } catch (e) { log.warn(`stat ${rel}: ${(e as Error).message}`); return; }
    if (st?.isDirectory()) return;
    const prev = this.ctx.db.get<{ size: number; mtime_ms: number; sha256: string | null; deleted: number; last_event_id: string | null }>('SELECT size, mtime_ms, sha256, deleted, last_event_id FROM file_state WHERE path = ?', rel);
    const cls = this.classify(rel);
    const ws = this.ctx.workstreamFor(rel);
    const claim = this.claimFor(rel);
    if (!st) {
      if (!prev || prev.deleted) return;
      const ev = this.ctx.events.emit({
        source: 'files', sourceEventId: `${rel}:deleted:${prev.sha256 ?? prev.mtime_ms}:${Date.now()}`, type: 'file.deleted', occurredAt: nowIso(),
        title: `${rel} deleted`, severity: cls.kind === 'content' ? 'warning' : 'notice', status: 'completed', provenance: reconcile ? 'INFERRED' : 'OBSERVED',
        confidence: reconcile ? 0.7 : 1, workstream: ws, payload: { path: rel, prevSize: prev.size, prevSha: prev.sha256, ...cls, checkedOutBy: claim, detectedAtStartup: reconcile },
        ref: { file: abs },
      });
      this.ctx.db.run('UPDATE file_state SET deleted = 1, last_event_id = ?, updated_at = ? WHERE path = ?', ev.id, nowIso(), rel);
      this.notify({ rel, kind: 'deleted', sha256: null, prevSha: prev.sha256, eventId: ev.id });
      return;
    }
    if (prev && !prev.deleted && prev.size === st.size && prev.mtime_ms === st.mtimeMs) return;
    let hash: string | null = null;
    if (!cls.metadataOnly && st.size <= TEXT_HASH_MAX) {
      hash = await this.hashRetry(abs);
      if (prev && !prev.deleted && hash && hash === prev.sha256) {
        // identical content (touch / atomic re-save): update metadata only, never re-ingest
        this.ctx.db.run('UPDATE file_state SET size = ?, mtime_ms = ?, updated_at = ? WHERE path = ?', st.size, st.mtimeMs, nowIso(), rel);
        return;
      }
    }
    const kind: FileChange['kind'] = !prev || prev.deleted ? 'created' : 'modified';
    if (!prev && reconcile === true && this.baselineRun) {
      this.ctx.db.run('INSERT OR REPLACE INTO file_state (path, size, mtime_ms, sha256, kind, vendor, metadata_only, deleted, last_event_id, updated_at) VALUES (?,?,?,?,?,?,?,0,NULL,?)',
        rel, st.size, st.mtimeMs, hash, cls.kind, cls.vendor ? 1 : 0, cls.metadataOnly ? 1 : 0, nowIso());
      if (hash) this.ctx.db.run('INSERT OR IGNORE INTO file_hash_history (path, sha256, first_event_id, seen_at) VALUES (?,?,NULL,?)', rel, hash, nowIso());
      return;
    }
    let revertedTo: { eventId: string | null; seenAt: string } | null = null;
    if (hash && prev?.sha256 && hash !== prev.sha256) {
      const h = this.ctx.db.get<{ first_event_id: string | null; seen_at: string }>('SELECT first_event_id, seen_at FROM file_hash_history WHERE path = ? AND sha256 = ?', rel, hash);
      if (h) revertedTo = { eventId: h.first_event_id, seenAt: h.seen_at };
    }
    const occurred = reconcile ? new Date(st.mtimeMs).toISOString() : nowIso();
    const ev = this.ctx.events.emit({
      source: 'files', sourceEventId: `${rel}:${kind}:${hash ?? `${st.size}:${st.mtimeMs}`}:${reconcile ? 'r' : Date.now()}`,
      type: revertedTo ? 'file.reverted' : `file.${kind}`, occurredAt: occurred,
      title: revertedTo ? `${rel} reverted to an earlier version` : `${rel} ${kind}`,
      summary: [
        cls.vendor ? 'vendor, patch-only (rule 9)' : null, cls.metadataOnly ? 'metadata only' : null,
        prev ? `${fmtBytes(prev.size)} -> ${fmtBytes(st.size)}` : fmtBytes(st.size), claim ? `checked out by ${claim.holder}` : null,
        revertedTo ? `content identical to the version first seen ${revertedTo.seenAt}` : null,
        reconcile ? 'detected at startup reconcile; time is the file mtime' : null,
      ].filter(Boolean).join(' · '),
      severity: cls.vendor ? 'notice' : 'info', status: 'completed', provenance: reconcile ? 'INFERRED' : 'OBSERVED', confidence: reconcile ? 0.8 : 1,
      workstream: ws, contentHash: hash,
      payload: { path: rel, size: st.size, prevSize: prev?.size ?? null, mtime: new Date(st.mtimeMs).toISOString(), sha256: hash, prevSha: prev?.sha256 ?? null, ...cls, checkedOutBy: claim, revertedTo, detectedAtStartup: reconcile, latencyMs: reconcile ? null : Date.now() - seenAt },
      ref: { file: abs },
    });
    if (!reconcile) this.stats.lastLatencyMs = Date.now() - st.mtimeMs;
    this.stats.changes++;
    this.ctx.db.run('INSERT OR REPLACE INTO file_state (path, size, mtime_ms, sha256, kind, vendor, metadata_only, deleted, last_event_id, updated_at) VALUES (?,?,?,?,?,?,?,0,?,?)',
      rel, st.size, st.mtimeMs, hash, cls.kind, cls.vendor ? 1 : 0, cls.metadataOnly ? 1 : 0, ev.id, nowIso());
    if (hash) this.ctx.db.run('INSERT OR IGNORE INTO file_hash_history (path, sha256, first_event_id, seen_at) VALUES (?,?,?,?)', rel, hash, ev.id, nowIso());
    this.notify({ rel, kind, sha256: hash, prevSha: prev?.sha256 ?? null, eventId: ev.id });
  }

  private baselineRun = false;

  /** Walk the watched scope and compare with file_state. First run ever = silent baseline. */
  async reconcile(): Promise<void> {
    const t0 = Date.now();
    const known = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM file_state')!.n;
    this.baselineRun = known === 0;
    const seen = new Set<string>();
    const walk = async (relDir: string, depth: number): Promise<void> => {
      if (depth > 24) return;
      let ents;
      try { ents = await fsp.readdir(join(this.root, relDir), { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const rel = relDir ? `${relDir}/${e.name}` : e.name;
        if (e.isSymbolicLink()) continue; // junctions/symlinks are never followed
        if (e.isDirectory()) { if (!this.excluded(rel, true)) await walk(rel, depth + 1); continue; }
        if (!e.isFile() || this.excluded(rel) || !this.inScope(rel)) continue;
        seen.add(rel);
        await this.examine(rel, Date.now(), true);
      }
    };
    for (const f of await fsp.readdir(this.root, { withFileTypes: true })) {
      if (f.isFile() && this.inScope(f.name) && !this.excluded(f.name)) { seen.add(f.name); await this.examine(f.name, Date.now(), true); }
    }
    for (const d of this.ctx.config.project.watch) if (existsSync(join(this.root, d)) && !this.excluded(d, true)) await walk(d, 0);
    for (const r of this.ctx.db.all<{ path: string }>('SELECT path FROM file_state WHERE deleted = 0')) {
      if (!seen.has(r.path) && this.inScope(r.path)) await this.examine(r.path, Date.now(), true);
    }
    if (this.baselineRun) {
      this.ctx.events.emit({
        source: 'files', sourceEventId: `baseline:${t0}`, type: 'file.baseline', occurredAt: nowIso(),
        title: `File baseline taken: ${seen.size} files in scope`, summary: 'First run - existing files recorded without per-file events. Changes from here on are events.',
        severity: 'info', status: 'completed', provenance: 'OBSERVED', payload: { files: seen.size, scope: this.ctx.config.project.watch },
      });
    }
    this.baselineRun = false;
    this.stats.reconcileMs = Date.now() - t0;
    log.info(`files: reconcile ${seen.size} files in ${this.stats.reconcileMs} ms`);
  }

  private claimFor(rel: string): { holder: string; path: string } | null {
    const rows = this.ctx.db.all<{ path: string; holder: string }>("SELECT path, holder FROM locks WHERE active = 1 AND kind = 'claim'");
    for (const r of rows) if (rel === r.path || rel.startsWith(r.path + '/') || r.path.startsWith(rel + '/')) return r;
    return null;
  }

  private notify(c: FileChange): void { for (const l of this.listeners) { try { l(c); } catch (e) { log.warn(`file listener: ${(e as Error).message}`); } } }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}
