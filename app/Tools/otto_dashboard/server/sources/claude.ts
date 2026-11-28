import { existsSync, readdirSync, statSync, openSync, readSync, closeSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import { join, basename } from 'node:path';
import type { Adapter, AppContext } from '../core/ctx.ts';
import type { ProcessMonitor } from '../core/processes.ts';
import { redactText } from '../core/redact.ts';
import { indexSearch, addLink } from '../core/events.ts';
import { frontmatter } from '../parsers/markdown.ts';
import { sha256 } from '../core/hash.ts';
import { nowIso, j, pj } from '../db/db.ts';
import { bus } from '../core/bus.ts';
import { log } from '../core/log.ts';

// Claude Code on this machine (verified for 2.1.26x):
//   ~/.claude/projects/<slug>/<sessionId>.jsonl  one JSON record per line: type user|assistant|attachment|system|
//     custom-title|last-prompt|queue-operation|mode|...; assistant.message.content[] has text/thinking/tool_use blocks
//     (one API message is split across several lines sharing message.id and usage); user content may hold tool_result
//     blocks with is_error. isSidechain marks subagent traffic.
//   ~/.claude/sessions/<pid>.json  live process registry: pid, sessionId, cwd, startedAt, kind, entrypoint, name.
//   ~/.claude/projects/<slug>/memory/*.md  auto-memory, one fact per file with frontmatter.
// Thinking blocks are NEVER read (their text is empty/signed anyway). Tool RESULTS are not stored, only is_error.

interface Cursor { offset: number; carry: string; seenMsgIds: string[] }

export class ClaudeSource implements Adapter {
  id = 'claude';
  private home: string;
  private timers: NodeJS.Timeout[] = [];
  private watchers: FSWatcher[] = [];
  private busy = false;
  live: Array<{ pid: number; sessionId: string; cwd: string; startedAt: string; kind: string; entrypoint: string; name: string; alive: boolean; transcript: string | null; lastWrite: string | null }> = [];
  scheduled: Array<{ name: string; state: string; next: string | null; last: string | null; result: string | null }> = [];

  private ctx: AppContext;
  private procs: ProcessMonitor;
  constructor(ctx: AppContext, procs: ProcessMonitor) {
    this.ctx = ctx; this.procs = procs;
    this.home = ctx.config.claude.home;
    ctx.sources.register('claude-sessions', 'claude', 'Claude Code sessions',
      `Transcripts under ~/.claude/projects (JSONL, format verified on this machine). Mode: ${ctx.config.claude.sessionMode}. Stores tool names, file paths and redacted command/prompt excerpts - never tool results or hidden reasoning. "Live" means the pid in ~/.claude/sessions is running; activity is "last observed" from transcript writes. Token usage is shown only where the transcript records it. Relevance to this project is INFERRED from cwd and keywords.`);
    ctx.sources.register('claude-memory', 'claude', 'OTTO memory files', 'Watches ~/.claude/projects/*/memory/*.md. Revision history starts when Mission Control first saw each file; earlier history is unknown.');
    ctx.sources.register('scheduled-tasks', 'claude', 'Scheduled tasks (Windows)', 'Windows Task Scheduler entries whose name matches project/nightly/claude/mission. Claude Desktop scheduled tasks are not exposed on disk in a verified format, so they are not listed.');
  }

  async start(): Promise<void> {
    if (!existsSync(this.home)) { this.ctx.sources.set('claude-sessions', 'disconnected', `No Claude home at ${this.home}`); this.ctx.sources.set('claude-memory', 'disconnected', 'No Claude home'); return; }
    this.scanMemory(true);
    await this.scanTranscripts(true);
    this.refreshLive();
    void this.refreshScheduled();
    // watch only the memory folders: a recursive watch on projects/ fires on every transcript append
    let memT: NodeJS.Timeout | null = null;
    for (const slug of readdirSync(join(this.home, 'projects'))) {
      const md = join(this.home, 'projects', slug, 'memory');
      if (!existsSync(md)) continue;
      try { const w = watch(md, () => { if (memT) clearTimeout(memT); memT = setTimeout(() => this.scanMemory(false), 1000); }); w.on('error', () => {}); this.watchers.push(w); } catch { /* poll covers it */ }
    }
    // transcripts are append-only and the active session's file grows constantly: 10 s keeps parsing cost low
    this.timers.push(setInterval(() => void this.scanTranscripts(false), 10_000));
    this.timers.push(setInterval(() => this.scanMemory(false), 120_000)); // the watcher above covers memory edits promptly
    this.timers.push(setInterval(() => this.refreshLive(), 15_000));
    this.timers.push(setInterval(() => void this.refreshScheduled(), 15 * 60_000));
  }
  async stop(): Promise<void> { this.timers.forEach(clearInterval); this.watchers.forEach((w) => w.close()); }

  // ------------------------------------------------------------------ memory

  scanMemory(initial: boolean): void {
    try {
      const pdir = join(this.home, 'projects');
      const seen = new Set<string>();
      let files = 0;
      for (const slug of readdirSync(pdir)) {
        const md = join(pdir, slug, 'memory');
        if (!existsSync(md)) continue;
        for (const f of readdirSync(md)) {
          if (!f.endsWith('.md')) continue;
          const p = join(md, f);
          seen.add(p);
          files++;
          let text: string;
          try { text = readFileSync(p, 'utf8'); } catch { continue; }
          const h = sha256(text);
          const row = this.ctx.db.get<{ sha256: string; deleted: number }>('SELECT sha256, deleted FROM memory_files WHERE path = ?', p);
          if (row && row.sha256 === h && !row.deleted) continue;
          const fm = frontmatter(text);
          const at = nowIso();
          const mtime = new Date(statSync(p).mtimeMs).toISOString();
          const change = !row ? (initial ? 'first-seen' : 'created') : row.deleted ? 'restored' : 'modified';
          this.ctx.db.run(`INSERT INTO memory_files (path, name, description, type, sha256, first_seen, last_changed, deleted) VALUES (?,?,?,?,?,?,?,0)
            ON CONFLICT(path) DO UPDATE SET name = excluded.name, description = excluded.description, type = excluded.type, sha256 = excluded.sha256, last_changed = excluded.last_changed, deleted = 0`,
            p, fm.data.name ?? f.replace(/\.md$/, ''), fm.data.description ?? null, fm.data['metadata.type'] ?? fm.data.type ?? null, h, at, mtime);
          this.ctx.db.run('INSERT INTO memory_revisions (path, sha256, at, content, change) VALUES (?,?,?,?,?)', p, h, mtime, redactText(text), change);
          indexSearch(this.ctx.db, 'memory', p, `Memory: ${fm.data.name ?? f}`, redactText(text), mtime);
          this.ctx.events.emit({
            source: 'claude-memory', sourceEventId: `${p}:${h}`, type: change === 'first-seen' ? 'memory.indexed' : 'memory.changed', occurredAt: mtime, actor: 'OTTO',
            title: change === 'first-seen' ? `Memory on file: ${fm.data.name ?? f}` : `OTTO ${change === 'created' ? 'learned' : 'updated'}: ${fm.data.name ?? f}`,
            summary: fm.data.description ?? null, severity: change === 'first-seen' ? 'info' : 'notice', status: 'completed', provenance: 'OBSERVED',
            payload: { path: p, name: fm.data.name, type: fm.data['metadata.type'] ?? null, change, slug }, ref: { file: p }, quiet: initial, workstream: 'Memory',
          });
        }
      }
      for (const r of this.ctx.db.all<{ path: string }>('SELECT path FROM memory_files WHERE deleted = 0')) {
        if (!seen.has(r.path)) {
          this.ctx.db.run('UPDATE memory_files SET deleted = 1, last_changed = ? WHERE path = ?', nowIso(), r.path);
          this.ctx.db.run('INSERT INTO memory_revisions (path, sha256, at, content, change) VALUES (?,?,?,?,?)', r.path, null, nowIso(), null, 'deleted');
          this.ctx.events.emit({ source: 'claude-memory', sourceEventId: `${r.path}:deleted:${Date.now()}`, type: 'memory.deleted', occurredAt: nowIso(), actor: 'OTTO', title: `Memory removed: ${basename(r.path)}`, severity: 'notice', status: 'completed', provenance: 'OBSERVED', payload: { path: r.path }, workstream: 'Memory' });
        }
      }
      this.ctx.sources.success('claude-memory', `${files} memory file(s)`, files);
    } catch (e) { this.ctx.sources.set('claude-memory', 'error', null, (e as Error).message); }
  }

  // ------------------------------------------------------------------ transcripts

  async scanTranscripts(initial: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const t0 = Date.now();
    try {
      const pdir = join(this.home, 'projects');
      let files = 0;
      let bytes = 0;
      for (const slug of readdirSync(pdir)) {
        const d = join(pdir, slug);
        let ents: string[];
        try { ents = readdirSync(d); } catch { continue; }
        for (const f of ents) {
          if (!f.endsWith('.jsonl')) continue;
          const p = join(d, f);
          files++;
          const st = statSync(p);
          bytes += st.size;
          const key = `claude.tx:${p}`;
          const cur = pj<Cursor>(this.ctx.db.get<{ value_json: string }>('SELECT value_json FROM cursors WHERE key = ?', key)?.value_json, { offset: 0, carry: '', seenMsgIds: [] });
          if (cur.offset === st.size) continue;
          if (cur.offset > st.size) { cur.offset = 0; cur.carry = ''; cur.seenMsgIds = []; }
          await this.ingestTranscript(p, slug, f.replace(/\.jsonl$/, ''), cur, st.size, initial);
          this.ctx.db.run('INSERT OR REPLACE INTO cursors (key, value_json, updated_at) VALUES (?,?,?)', key, j({ ...cur, seenMsgIds: cur.seenMsgIds.slice(-400) }), nowIso());
          await new Promise((r) => setImmediate(r));
        }
      }
      const n = this.ctx.db.get<{ n: number; rel: number }>('SELECT COUNT(*) AS n, SUM(relevant) AS rel FROM sessions')!;
      this.ctx.sources.success('claude-sessions', `${n.n} session transcript(s), ${n.rel ?? 0} relevant to this project · ${(bytes / 1048576).toFixed(0)} MB${initial ? ` · backfill ${Date.now() - t0} ms` : ''}`, n.n);
    } catch (e) {
      this.ctx.sources.set('claude-sessions', 'error', null, (e as Error).message);
      log.error(`claude scan: ${(e as Error).stack}`);
    } finally { this.busy = false; }
  }

  private relevance(cwd: string | null, text: string, slug: string): { relevant: boolean; why: string } {
    const root = this.ctx.config.project.root.toLowerCase();
    if (cwd && cwd.toLowerCase().startsWith(root)) return { relevant: true, why: 'cwd inside the project root' };
    // Claude names a project's transcript folder after its path: C:\a\b_c -> C--a-b-c
    const rootSlug = this.ctx.config.project.root.replace(/[:\\/ ]/g, '-').replace(/_/g, '-').toLowerCase();
    if (rootSlug && slug.toLowerCase().startsWith(rootSlug)) return { relevant: true, why: `transcript folder ${slug}` };
    const kw = this.ctx.config.claude.relevanceKeywords.find((k) => text.toLowerCase().includes(k.toLowerCase()));
    if (kw) return { relevant: true, why: `mentions "${kw}" (keyword match, INFERRED)` };
    return { relevant: false, why: 'no project cwd or keyword seen' };
  }

  private async ingestTranscript(path: string, slug: string, sessionId: string, cur: Cursor, size: number, initial: boolean): Promise<void> {
    const mode = this.ctx.config.claude.sessionMode;
    const max = this.ctx.config.claude.maxExcerpt;
    const excerpt = (s: string) => (mode === 'metadata' ? null : redactText(s).replace(/\s+/g, ' ').slice(0, max));
    const seen = new Set(cur.seenMsgIds);
    const row = this.ctx.db.get<Record<string, unknown>>('SELECT * FROM sessions WHERE id = ?', sessionId);
    const s = {
      cwd: (row?.cwd as string) ?? null, title: (row?.title as string) ?? null, started: (row?.started_at as string) ?? null, last: (row?.last_at as string) ?? null,
      entry: (row?.entrypoint as string) ?? null, version: (row?.version as string) ?? null, model: (row?.model as string) ?? null,
      user: Number(row?.user_turns ?? 0), asst: Number(row?.assistant_msgs ?? 0), tools: Number(row?.tool_calls ?? 0), errs: Number(row?.tool_errors ?? 0), side: Number(row?.sidechain_msgs ?? 0),
      inTok: Number(row?.input_tokens ?? 0), outTok: Number(row?.output_tokens ?? 0), cr: Number(row?.cache_read_tokens ?? 0), cc: Number(row?.cache_create_tokens ?? 0),
      first: (row?.first_prompt as string | null) ?? null, lastText: (row?.last_text as string | null) ?? null, files: new Set<string>(pj<string[]>(row?.files_touched_json, [])), cmds: Number(row?.commands ?? 0),
      relevant: Number(row?.relevant ?? 0) === 1, why: (row?.relevance as string) ?? '', probe: '',
    };
    const fd = openSync(path, 'r');
    const pendingEvents: Array<Parameters<AppContext['events']['emit']>[0]> = [];
    try {
      let offset = cur.offset;
      while (offset < size) {
        const len = Math.min(4 << 20, size - offset);
        const buf = Buffer.alloc(len);
        const n = readSync(fd, buf, 0, len, offset);
        if (n <= 0) break;
        offset += n;
        const text = cur.carry + buf.subarray(0, n).toString('utf8');
        const lines = text.split('\n');
        cur.carry = lines.pop() ?? '';
        if (cur.carry.length > 64 << 20) cur.carry = ''; // pathological line: drop rather than grow unbounded
        let lineIdx = 0;
        for (const line of lines) {
          lineIdx++;
          if (!line.trim()) continue;
          let o: Record<string, any>;
          try { o = JSON.parse(line); } catch { continue; }
          const ts: string | null = o.timestamp ?? null;
          if (ts) { if (!s.started || ts < s.started) s.started = ts; if (!s.last || ts > s.last) s.last = ts; }
          if (o.cwd && !s.cwd) s.cwd = o.cwd;
          if (o.entrypoint) s.entry = o.entrypoint;
          if (o.version) s.version = o.version;
          if (o.isSidechain) s.side++;
          if (o.type === 'custom-title' && o.customTitle) s.title = String(o.customTitle).slice(0, 200);
          if (o.type === 'user' && o.message) {
            const c = o.message.content;
            if (typeof c === 'string') {
              if (!o.isSidechain) s.user++;
              if (!s.first && !o.isSidechain) { s.first = excerpt(c); s.probe += c.slice(0, 4000); }
              if (!o.isSidechain && ts && !/^\[Request interrupted/.test(c)) pendingEvents.push({ source: 'claude-sessions', sourceEventId: `${sessionId}:${o.uuid ?? ts}`, type: 'claude.prompt', occurredAt: ts, actor: 'DIRECTOR', title: `Prompt: ${(excerpt(c) ?? '(metadata-only mode)').slice(0, 140)}`, summary: excerpt(c), severity: 'info', status: 'completed', provenance: 'OBSERVED', sensitivity: 'sensitive', payload: { sessionId, chars: c.length }, ref: { file: path, note: `uuid ${o.uuid}` } });
            } else if (Array.isArray(c)) {
              for (const b of c) {
                if (b?.type === 'text' && typeof b.text === 'string' && /^\[Request interrupted by user/.test(b.text) && ts) pendingEvents.push({ source: 'claude-sessions', sourceEventId: `${sessionId}:${o.uuid}:int`, type: 'claude.interrupted', occurredAt: ts, actor: 'DIRECTOR', title: 'Session interrupted by the user', severity: 'info', status: 'completed', provenance: 'OBSERVED', payload: { sessionId }, ref: { file: path } });
                if (b?.type === 'tool_result' && b.is_error) {
                  s.errs++;
                  if (ts) pendingEvents.push({ source: 'claude-sessions', sourceEventId: `${sessionId}:${b.tool_use_id}:err`, type: 'claude.tool_error', occurredAt: ts, actor: 'OTTO', title: `Tool call failed`, summary: mode === 'metadata' ? null : excerpt(typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '').slice(0, 2000)), severity: 'warning', status: 'failed', provenance: 'OBSERVED', payload: { sessionId, toolUseId: b.tool_use_id }, ref: { file: path } });
                }
              }
            }
          }
          if (o.type === 'assistant' && o.message) {
            const m = o.message;
            if (m.model) s.model = m.model;
            if (m.id && !seen.has(m.id)) {
              seen.add(m.id);
              cur.seenMsgIds.push(m.id);
              s.asst++;
              const u = m.usage;
              if (u) { s.inTok += u.input_tokens ?? 0; s.outTok += u.output_tokens ?? 0; s.cr += u.cache_read_input_tokens ?? 0; s.cc += u.cache_creation_input_tokens ?? 0; }
            }
            for (const b of m.content ?? []) {
              if (b.type === 'text' && b.text && !o.isSidechain) { s.lastText = excerpt(b.text); if (s.probe.length < 20000) s.probe += b.text.slice(0, 2000); }
              if (b.type === 'tool_use') {
                s.tools++;
                const input = b.input ?? {};
                const target: string | null = input.file_path ?? input.notebook_path ?? input.path ?? input.url ?? null;
                const cmd: string | null = input.command ?? null;
                if (target && /^(Edit|Write|NotebookEdit|MultiEdit)$/.test(b.name)) s.files.add(String(target));
                if (cmd) s.cmds++;
                if (cmd && s.probe.length < 20000) s.probe += ' ' + String(cmd).slice(0, 500);
                if (target && s.probe.length < 20000) s.probe += ' ' + String(target);
                if (ts) pendingEvents.push({
                  source: 'claude-sessions', sourceEventId: `${sessionId}:${b.id}`, type: /^(Edit|Write|NotebookEdit|MultiEdit)$/.test(b.name) ? 'claude.file_edit' : cmd ? 'claude.command' : 'claude.tool',
                  occurredAt: ts, actor: o.isSidechain ? 'subagent' : 'OTTO', title: `${b.name}${target ? ` ${String(target).slice(0, 160)}` : ''}${cmd && mode !== 'metadata' ? `: ${redactText(String(cmd)).slice(0, 160)}` : ''}`,
                  summary: input.description ? excerpt(String(input.description)) : null, severity: 'info', status: 'completed', provenance: 'OBSERVED', sensitivity: cmd ? 'sensitive' : 'normal',
                  payload: { sessionId, tool: b.name, target, command: cmd && mode !== 'metadata' ? redactText(String(cmd)).slice(0, 1000) : null, sidechain: !!o.isSidechain }, ref: { file: path, note: `tool_use ${b.id}` },
                  workstream: target ? this.ctx.workstreamFor(toProjectRel(String(target), this.ctx.config.project.root) ?? '') : null,
                });
              }
            }
          }
        }
        void lineIdx;
        await new Promise((r) => setImmediate(r));
      }
      cur.offset = offset;
    } finally { closeSync(fd); }
    const rel = s.relevant ? { relevant: true, why: s.why } : this.relevance(s.cwd, s.probe, slug);
    this.ctx.db.run(`INSERT OR REPLACE INTO sessions (id, slug, file, cwd, title, started_at, last_at, entrypoint, version, model, user_turns, assistant_msgs, tool_calls, tool_errors, sidechain_msgs,
      input_tokens, output_tokens, cache_read_tokens, cache_create_tokens, relevant, relevance, first_prompt, last_text, files_touched_json, commands, bytes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      sessionId, slug, path, s.cwd, s.title, s.started, s.last, s.entry, s.version, s.model, s.user, s.asst, s.tools, s.errs, s.side, s.inTok, s.outTok, s.cr, s.cc,
      rel.relevant ? 1 : 0, rel.why, s.first, s.lastText, j([...s.files].slice(0, 500)), s.cmds, size);
    // Only project-relevant sessions put their tool calls on the project timeline; others keep metadata only.
    if (rel.relevant) {
      if (!row) this.ctx.events.emit({ source: 'claude-sessions', sourceEventId: `${sessionId}:start`, type: 'claude.session', occurredAt: s.started ?? nowIso(), actor: 'OTTO', title: `Claude session: ${s.title ?? s.first?.slice(0, 100) ?? sessionId}`, summary: rel.why, severity: 'info', status: 'unknown', provenance: 'OBSERVED', quiet: initial, payload: { sessionId, cwd: s.cwd, entrypoint: s.entry }, ref: { file: path }, workstream: 'Agents' });
      for (const e of pendingEvents) {
        const r = this.ctx.events.emit({ ...e, quiet: initial });
        if (r.inserted) addLink(this.ctx.db, { kind: 'event', id: r.id }, { kind: 'session', id: sessionId }, 'same_transcript');
      }
      indexSearch(this.ctx.db, 'session', sessionId, `Session: ${s.title ?? sessionId}`, [s.first, s.lastText, [...s.files].join('\n')].filter(Boolean).join('\n'), s.last);
    }
    if (!initial) bus.publish('ingest', { session: sessionId });
  }

  // ------------------------------------------------------------------ live sessions

  refreshLive(): void {
    const d = join(this.home, 'sessions');
    if (!existsSync(d)) { this.live = []; return; }
    const out: typeof this.live = [];
    for (const f of readdirSync(d)) {
      if (!/^\d+\.json$/.test(f)) continue;
      try {
        const o = JSON.parse(readFileSync(join(d, f), 'utf8'));
        const tx = this.ctx.db.get<{ file: string; last_at: string }>('SELECT file, last_at FROM sessions WHERE id = ?', o.sessionId);
        let lastWrite: string | null = null;
        if (tx?.file && existsSync(tx.file)) lastWrite = new Date(statSync(tx.file).mtimeMs).toISOString();
        out.push({ pid: o.pid, sessionId: o.sessionId, cwd: o.cwd, startedAt: new Date(o.startedAt).toISOString(), kind: o.kind, entrypoint: o.entrypoint, name: o.name, alive: this.procs.alive(o.pid), transcript: tx?.file ?? null, lastWrite });
      } catch { /* partial write */ }
    }
    const before = this.live.filter((l) => l.alive).map((l) => l.pid).sort().join();
    // a live process that disappeared: record when it was last observed and whether its last message names a stop condition
    for (const prev of this.live.filter((l) => l.alive)) {
      const now = out.find((x) => x.pid === prev.pid);
      if (now?.alive) continue;
      const sess = this.ctx.db.get<{ relevant: number; last_text: string | null; title: string | null; last_at: string | null }>('SELECT relevant, last_text, title, last_at FROM sessions WHERE id = ?', prev.sessionId);
      if (!sess?.relevant) continue;
      const stopCond = /stop condition|three failed attempts|went red|under 40 ?GB|needs human hands|ask-first|stopping here|STOP:/i.test(sess.last_text ?? '');
      this.ctx.events.emit({
        source: 'claude-sessions', sourceEventId: `${prev.sessionId}:ended:${prev.pid}`, type: stopCond ? 'claude.session_stopped' : 'claude.session_ended', occurredAt: sess.last_at ?? nowIso(), actor: 'OTTO',
        title: stopCond ? `Agent session stopped on a stop condition: ${sess.title ?? prev.name}` : `Agent session ended: ${sess.title ?? prev.name}`,
        summary: stopCond ? 'INFERRED from the last message text. Read the session for the exact reason.' : 'Process no longer running; time is the last transcript write.',
        severity: stopCond ? 'warning' : 'info', status: 'completed', provenance: 'INFERRED', confidence: stopCond ? 0.7 : 0.9, payload: { sessionId: prev.sessionId, pid: prev.pid }, workstream: 'Agents',
      });
    }
    this.live = out;
    if (before !== out.filter((l) => l.alive).map((l) => l.pid).sort().join()) bus.publish('ingest', { liveSessions: out.filter((l) => l.alive).length });
  }

  async refreshScheduled(): Promise<void> {
    const { run } = await import('../core/proc.ts');
    const r = await run('schtasks', ['/query', '/fo', 'CSV', '/v', '/nh'], { timeoutMs: 30_000, maxBytes: 8 << 20 });
    if (r.code !== 0) { this.ctx.sources.set('scheduled-tasks', 'error', null, r.stderr.slice(0, 200)); return; }
    const rows: typeof this.scheduled = [];
    for (const line of r.stdout.split(/\r?\n/)) {
      const cells = [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]);
      if (cells.length < 8) continue;
      const name = cells[1];
      if (!/project|nightly|claude|mission|otto/i.test(name)) continue;
      if (rows.some((x) => x.name === name)) continue;
      rows.push({ name, next: cells[2] || null, state: cells[3], last: cells[5] || null, result: cells[6] || null });
    }
    this.scheduled = rows;
    this.ctx.sources.success('scheduled-tasks', `${rows.length} matching Windows task(s)`, rows.length);
  }
}

export function toProjectRel(p: string, root: string): string | null {
  const a = p.replace(/\//g, '\\').toLowerCase();
  const r = root.toLowerCase();
  if (!a.startsWith(r)) return null;
  return p.slice(root.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
}
