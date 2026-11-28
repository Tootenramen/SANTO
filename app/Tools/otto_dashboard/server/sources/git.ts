import { watch, existsSync, readFileSync, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { Adapter, AppContext } from '../core/ctx.ts';
import { run } from '../core/proc.ts';
import { sha256, stableId } from '../core/hash.ts';
import { addLink, indexSearch } from '../core/events.ts';
import { parseIgnore, isIgnored, type IgnoreRule } from '../core/glob.ts';
import { nowIso, j, pj } from '../db/db.ts';
import { bus } from '../core/bus.ts';
import { log } from '../core/log.ts';

export interface TreeEntry { path: string; xy: string; kind: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'unmerged' | 'typechange' | 'copied'; staged: boolean; unstaged: boolean; oldPath?: string; lfs: boolean }
export interface TreeState { branch: string | null; oid: string | null; upstream: string | null; ahead: number | null; behind: number | null; entries: TreeEntry[]; at: string; fingerprint: string }

const HASH_RE = /^[0-9a-f]{7,40}$/;

export class GitSource implements Adapter {
  id = 'git';
  private root: string;
  private timers: NodeJS.Timeout[] = [];
  private watcher: FSWatcher | null = null;
  private lfsRules: IgnoreRule[] = [];
  tree: TreeState | null = null;
  branches: Array<{ name: string; oid: string; upstream: string | null; current: boolean; date: string | null }> = [];
  worktrees: Array<{ path: string; head: string | null; branch: string | null; detached: boolean; locked: boolean }> = [];
  lfsVersion: string | null = null;
  remotes: string[] = [];
  private refreshing = false;

  private ctx: AppContext;
  constructor(ctx: AppContext) {
    this.ctx = ctx;
    this.root = ctx.config.project.root;
    ctx.sources.register('git', 'git', 'Git repository',
      'Local repository only. No remote PRs/CI (no authorized integration exists). LFS objects are shown as pointers (oid/size), never as text. Uses --no-optional-locks so it never takes index.lock.');
  }

  git(args: string[], timeoutMs = 60_000, maxBytes?: number) {
    return run('git', ['-c', 'core.quotepath=off', '-c', 'color.ui=false', '--no-optional-locks', ...args], { cwd: this.root, timeoutMs, maxBytes });
  }

  async start(): Promise<void> {
    if (!existsSync(join(this.root, '.git'))) { this.ctx.sources.set('git', 'disconnected', 'No .git directory at project root'); return; }
    this.loadLfsRules();
    const v = await run('git', ['lfs', 'version'], { timeoutMs: 10_000 });
    this.lfsVersion = v.code === 0 ? v.stdout.trim() : null;
    await this.refreshAll(true);
    try {
      this.watcher = watch(join(this.root, '.git', 'logs'), { recursive: true }, () => this.scheduleRefresh());
      this.watcher.on('error', () => { /* poll fallback covers it */ });
    } catch { /* poll fallback */ }
    // git status runs when a watched file changes (scheduleTreeRefresh); this poll is only a fallback
    this.timers.push(setInterval(() => void this.refreshTree(), 60_000));
    this.timers.push(setInterval(() => void this.refreshAll(false), 120_000));
  }

  async stop(): Promise<void> {
    this.timers.forEach(clearInterval);
    this.watcher?.close();
  }

  private treePending: NodeJS.Timeout | null = null;
  /** Debounced working-tree refresh, triggered by project file events. */
  scheduleTreeRefresh(): void {
    if (this.treePending) clearTimeout(this.treePending);
    this.treePending = setTimeout(() => { this.treePending = null; void this.refreshTree(); }, 2500);
  }

  private pending: NodeJS.Timeout | null = null;
  private scheduleRefresh() {
    if (this.pending) clearTimeout(this.pending);
    this.pending = setTimeout(() => { this.pending = null; void this.refreshAll(false); }, 1200);
  }

  loadLfsRules(): void {
    const p = join(this.root, '.gitattributes');
    if (!existsSync(p)) return;
    const lfsPatterns = readFileSync(p, 'utf8').split(/\r?\n/).filter((l) => /filter=lfs/.test(l)).map((l) => l.trim().split(/\s+/)[0]);
    this.lfsRules = parseIgnore(lfsPatterns.join('\n'));
  }

  isLfsPath(path: string): boolean {
    return this.lfsRules.length > 0 && isIgnored(this.lfsRules, path);
  }

  async refreshAll(initial: boolean): Promise<void> {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      await this.refreshRefs();
      const n = await this.refreshCommits(initial);
      await this.refreshTree();
      const count = this.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM commits')!.n;
      const first = this.ctx.db.get<{ t: string }>('SELECT MIN(committed_at) AS t FROM commits')?.t;
      this.ctx.sources.success('git', `${count} commits · ${this.branches.length} branch(es) · ${this.worktrees.length} worktree(s)${this.remotes.length ? '' : ' · no remotes'}`, count, { from: first, to: nowIso(), complete: true });
      if (n > 0 && !initial) bus.publish('git', { newCommits: n });
    } catch (e) {
      this.ctx.sources.set('git', 'error', null, (e as Error).message);
      log.error(`git refresh: ${(e as Error).stack}`);
    } finally { this.refreshing = false; }
  }

  async refreshRefs(): Promise<void> {
    const b = await this.git(['for-each-ref', '--format=%(refname:short)%09%(objectname)%09%(upstream:short)%09%(HEAD)%09%(committerdate:iso-strict)', 'refs/heads']);
    this.branches = b.stdout.split('\n').filter(Boolean).map((l) => { const [name, oid, up, head, date] = l.split('\t'); return { name, oid, upstream: up || null, current: head === '*', date: date || null }; });
    const w = await this.git(['worktree', 'list', '--porcelain']);
    this.worktrees = [];
    let cur: (typeof this.worktrees)[number] | null = null;
    for (const l of w.stdout.split('\n')) {
      if (l.startsWith('worktree ')) { cur = { path: l.slice(9), head: null, branch: null, detached: false, locked: false }; this.worktrees.push(cur); }
      else if (cur && l.startsWith('HEAD ')) cur.head = l.slice(5);
      else if (cur && l.startsWith('branch ')) cur.branch = l.slice(7).replace('refs/heads/', '');
      else if (cur && l === 'detached') cur.detached = true;
      else if (cur && l.startsWith('locked')) cur.locked = true;
    }
    const r = await this.git(['remote']);
    this.remotes = r.stdout.split('\n').filter(Boolean);
  }

  /** Ingest every commit reachable from any ref. Idempotent (INSERT OR IGNORE). Returns number of new commits. */
  async refreshCommits(initial: boolean): Promise<number> {
    const known = new Set(this.ctx.db.all<{ hash: string }>('SELECT hash FROM commits').map((r) => r.hash));
    const count = await this.git(['rev-list', '--all', '--count']);
    if (count.code === 0 && +count.stdout.trim() === known.size) return 0;
    const fmt = '%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cI%x1f%D%x1f%s%x1f%b%x1d';
    const res = await this.git(['log', '--all', '--no-renames', '--numstat', `--format=${fmt}`], 300_000, 256 * 1024 * 1024);
    if (res.code !== 0) throw new Error(`git log failed: ${res.stderr.slice(0, 300)}`);
    let added = 0;
    const records = res.stdout.split('\x1e').filter((r) => r.trim());
    const backlogHashes = this.backlogHashRefs();
    this.ctx.db.tx(() => {
      for (const rec of records) {
        const [head, numstat = ''] = rec.split('\x1d');
        const [hash, parents, an, ae, aI, cI, refs, subject, body] = head.split('\x1f');
        if (known.has(hash)) continue;
        const files: Array<{ path: string; add: number | null; del: number | null; binary: boolean; lfs: boolean }> = [];
        for (const l of numstat.split('\n')) {
          const m = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(l.trim());
          if (!m) continue;
          const binary = m[1] === '-';
          files.push({ path: m[3], add: binary ? null : +m[1], del: binary ? null : +m[2], binary, lfs: this.isLfsPath(m[3]) });
        }
        const ins = files.reduce((a, f) => a + (f.add ?? 0), 0);
        const del = files.reduce((a, f) => a + (f.del ?? 0), 0);
        const proof = extractProof(body || '');
        const committedAt = new Date(cI).toISOString();
        this.ctx.db.run(`INSERT OR IGNORE INTO commits (hash, parents, author_name, author_email, authored_at, committed_at, subject, body, proof_line,
          files_changed, insertions, deletions, binary_files, lfs_files, refs, is_merge) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          hash, parents, an, ae, new Date(aI).toISOString(), committedAt, subject, body, proof, files.length, ins, del,
          files.filter((f) => f.binary).length, files.filter((f) => f.lfs).length, refs || null, parents.split(' ').filter(Boolean).length > 1 ? 1 : 0);
        for (const f of files) {
          this.ctx.db.run('INSERT OR IGNORE INTO commit_files (hash, path, additions, deletions, is_binary, is_lfs) VALUES (?,?,?,?,?,?)', hash, f.path, f.add, f.del, f.binary ? 1 : 0, f.lfs ? 1 : 0);
        }
        const ws = majorityWorkstream(files.map((f) => f.path), this.ctx.workstreamFor);
        this.ctx.events.emit({
          source: 'git', sourceEventId: `commit:${hash}`, type: 'git.commit', occurredAt: committedAt, actor: an,
          title: subject, summary: proof, severity: 'info', status: 'completed', provenance: 'OBSERVED', workstream: ws,
          payload: { hash, short: hash.slice(0, 8), parents: parents.split(' ').filter(Boolean), files: files.length, insertions: ins, deletions: del,
            binary: files.filter((f) => f.binary).length, lfs: files.filter((f) => f.lfs).length, refs },
          ref: { commit: hash }, searchText: `${hash} ${body}\n${files.slice(0, 400).map((f) => f.path).join('\n')}`, quiet: initial,
        });
        indexSearch(this.ctx.db, 'commit', hash, subject, `${hash}\n${body}`, committedAt);
        // evidence-based links
        for (const [short, keys] of backlogHashes) if (hash.startsWith(short)) for (const k of keys) addLink(this.ctx.db, { kind: 'commit', id: hash }, { kind: 'backlog', id: k }, 'hash_in_backlog', `BACKLOG.md cites ${short}`);
        for (const m of (body || '').matchAll(evidenceLinkRe(this.ctx.config.evidence.root))) addLink(this.ctx.db, { kind: 'commit', id: hash }, { kind: 'evidence_folder', id: m[1] }, 'path_in_message', m[0]);
        if (files.some((f) => f.path === 'BACKLOG.md')) addLink(this.ctx.db, { kind: 'commit', id: hash }, { kind: 'file', id: 'BACKLOG.md' }, 'touches_file');
        added++;
      }
    });
    if (added) log.info(`git: ingested ${added} commit(s)`);
    return added;
  }

  /** Short hashes that BACKLOG.md items cite, mapped to item keys. */
  backlogHashRefs(): Map<string, string[]> {
    const m = new Map<string, string[]>();
    for (const r of this.ctx.db.all<{ key: string; hashes_json: string }>('SELECT key, hashes_json FROM backlog_items WHERE present = 1')) {
      for (const h of pj<string[]>(r.hashes_json, [])) { const a = m.get(h) ?? []; a.push(r.key); m.set(h, a); }
    }
    return m;
  }

  async refreshTree(): Promise<void> {
    const r = await this.git(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=normal'], 60_000);
    if (r.code !== 0) { this.ctx.sources.set('git', 'error', null, r.stderr.slice(0, 300)); return; }
    const parts = r.stdout.split('\0');
    const st: TreeState = { branch: null, oid: null, upstream: null, ahead: null, behind: null, entries: [], at: nowIso(), fingerprint: '' };
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) continue;
      if (p.startsWith('# branch.oid ')) st.oid = p.slice(13);
      else if (p.startsWith('# branch.head ')) st.branch = p.slice(14);
      else if (p.startsWith('# branch.upstream ')) st.upstream = p.slice(18);
      else if (p.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(p); if (m) { st.ahead = +m[1]; st.behind = +m[2]; } }
      else if (p.startsWith('1 ')) { const f = p.split(' '); const path = f.slice(8).join(' '); st.entries.push(entry(f[1], path, this.isLfsPath(path))); }
      else if (p.startsWith('2 ')) { const f = p.split(' '); const path = f.slice(9).join(' '); const e = entry(f[1], path, this.isLfsPath(path)); e.kind = 'renamed'; e.oldPath = parts[++i]; st.entries.push(e); }
      else if (p.startsWith('u ')) { const f = p.split(' '); const path = f.slice(10).join(' '); st.entries.push({ ...entry(f[1], path, this.isLfsPath(path)), kind: 'unmerged' }); }
      else if (p.startsWith('? ')) { const path = p.slice(2); st.entries.push({ path, xy: '??', kind: 'untracked', staged: false, unstaged: true, lfs: this.isLfsPath(path) }); }
    }
    st.fingerprint = sha256(JSON.stringify([st.oid, st.entries.map((e) => [e.path, e.xy])]));
    const prev = this.tree;
    this.tree = st;
    const cursor = this.ctx.db.get<{ value_json: string }>("SELECT value_json FROM cursors WHERE key = 'git.tree'");
    const prevFp = prev?.fingerprint ?? pj<{ fp: string }>(cursor?.value_json, { fp: '' }).fp;
    if (prevFp !== st.fingerprint) {
      const dirty = st.entries.length > 0;
      this.ctx.events.emit({
        source: 'git', sourceEventId: `tree:${st.fingerprint}:${st.at}`, type: dirty ? 'git.tree_dirty' : 'git.tree_clean', occurredAt: st.at,
        title: dirty ? `Working tree dirty: ${st.entries.length} change(s) on ${st.branch}` : `Working tree clean at ${st.oid?.slice(0, 8)}`,
        summary: dirty ? st.entries.slice(0, 12).map((e) => `${e.xy} ${e.path}${e.lfs ? ' (LFS)' : ''}`).join('\n') : null,
        severity: dirty ? 'warning' : 'info', status: dirty ? 'active' : 'completed', provenance: 'OBSERVED',
        workstream: majorityWorkstream(st.entries.map((e) => e.path), this.ctx.workstreamFor),
        payload: { branch: st.branch, oid: st.oid, entries: st.entries.slice(0, 500), count: st.entries.length, rule: '00_RULES rule 5: never sleep on a dirty tree' },
        ref: { commit: st.oid ?? undefined },
      });
      this.ctx.db.run("INSERT OR REPLACE INTO cursors (key, value_json, updated_at) VALUES ('git.tree', ?, ?)", j({ fp: st.fingerprint }), st.at);
      bus.publish('git', { tree: this.summaryTree() });
    }
  }

  summaryTree() {
    return this.tree ? { ...this.tree, count: this.tree.entries.length } : null;
  }

  // ------------------------------------------------------------- on-demand queries (validated inputs)

  async diff(hash: string, path: string): Promise<{ kind: 'text' | 'binary' | 'lfs' | 'too_large'; text?: string; pointer?: LfsPointer | null; note: string }> {
    if (!HASH_RE.test(hash)) throw new Error('invalid hash');
    const cf = this.ctx.db.get<{ is_binary: number; is_lfs: number }>('SELECT is_binary, is_lfs FROM commit_files WHERE hash = ? AND path = ?', hash, path);
    if (!cf) throw new Error('file not in commit');
    if (cf.is_lfs) return { kind: 'lfs', pointer: await this.lfsPointer(hash, path), note: 'Git LFS object - binary content is never rendered as a text diff.' };
    if (cf.is_binary) return { kind: 'binary', note: 'Binary file - no text diff.' };
    const r = await this.git(['show', '--format=', '--no-ext-diff', '--no-textconv', hash, '--', path], 30_000, 400_000);
    if (r.truncated) return { kind: 'too_large', text: r.stdout.slice(0, 400_000), note: 'Diff truncated at 400 KB.' };
    return { kind: 'text', text: r.stdout, note: '' };
  }

  async lfsPointer(hash: string, path: string): Promise<LfsPointer | null> {
    const r = await this.git(['cat-file', '-p', `${hash}:${path}`], 10_000, 2048);
    return parseLfsPointer(r.stdout);
  }

  async workingDiff(path: string): Promise<{ kind: string; text?: string; note: string }> {
    const e = this.tree?.entries.find((x) => x.path === path);
    if (!e) throw new Error('path not in working tree changes');
    if (e.lfs) return { kind: 'lfs', note: 'LFS-tracked binary - metadata only. Binary assets cannot be diffed or merged as text.' };
    if (e.kind === 'untracked') return { kind: 'untracked', note: 'Untracked file - no diff base. Open the file to read it.' };
    const r = await this.git(['diff', '--no-ext-diff', 'HEAD', '--', path], 30_000, 400_000);
    return { kind: 'text', text: r.stdout, note: r.truncated ? 'Truncated at 400 KB.' : '' };
  }
}

export interface LfsPointer { oid: string; size: number }
export function parseLfsPointer(text: string): LfsPointer | null {
  if (!text.startsWith('version https://git-lfs.github.com/spec/v1')) return null;
  const oid = /oid sha256:([0-9a-f]{64})/.exec(text)?.[1];
  const size = /size (\d+)/.exec(text)?.[1];
  return oid && size ? { oid, size: +size } : null;
}

export function extractProof(body: string): string | null {
  const lines = body.split(/\r?\n/);
  const i = lines.findIndex((l) => /^\s*Proof\b/i.test(l));
  if (i >= 0) {
    const buf = [lines[i]];
    for (let k = i + 1; k < lines.length && lines[k].trim() && !/^\s*(Co-Authored-By|Evidence|Known|Not yet)/i.test(lines[k]); k++) buf.push(lines[k]);
    return buf.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
  }
  const any = lines.find((l) => /\bProof\b|SELFTEST PASS|Result: Succeeded|GREEN \d+\/\d+/.test(l));
  return any ? any.trim().slice(0, 600) : null;
}

function entry(xy: string, path: string, lfs: boolean): TreeEntry {
  const x = xy[0];
  const y = xy[1];
  const c = x !== '.' ? x : y;
  const kind: TreeEntry['kind'] = c === 'A' ? 'added' : c === 'D' ? 'deleted' : c === 'R' ? 'renamed' : c === 'C' ? 'copied' : c === 'T' ? 'typechange' : 'modified';
  return { path, xy, kind, staged: x !== '.', unstaged: y !== '.', lfs };
}

export function majorityWorkstream(paths: string[], fn: (p: string) => string | null): string | null {
  const c = new Map<string, number>();
  for (const p of paths) { const w = fn(p); if (w) c.set(w, (c.get(w) ?? 0) + 1); }
  let best: string | null = null;
  let n = 0;
  for (const [w, k] of c) if (k > n) { best = w; n = k; }
  return best;
}

export { stableId };


/** Commit messages cite evidence folders by path: the evidence root in full, or just its folder name, then the run folder. */
function evidenceLinkRe(evidenceRoot: string): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const root = evidenceRoot.replace(/[\\/]+$/, '');
  const base = root.split(/[\\/]/).pop() || 'evidence';
  const full = esc(root).replace(/\\\\|\//g, '[\\\\/]');
  return new RegExp('(?:' + full + '[\\\\/]|' + esc(base) + '[\\\\/])([\\w.\\-]+)', 'g');
}
