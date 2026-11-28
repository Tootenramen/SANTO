import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Adapter, AppContext } from '../core/ctx.ts';
import type { FileSource } from './files.ts';
import type { GitSource } from './git.ts';
import { sha256, stableId } from '../core/hash.ts';
import { indexSearch, addLink } from '../core/events.ts';
import { sections } from '../parsers/markdown.ts';
import { parseBacklog, type BacklogDoc, type BacklogItem } from '../parsers/backlog.ts';
import { askFirstTags } from '../parsers/reports.ts';
import { nowIso, j, pj } from '../db/db.ts';
import { bus } from '../core/bus.ts';
import { log } from '../core/log.ts';

// Authority documents + BACKLOG.md. Snapshots every distinct version, sections for search, and turns BACKLOG
// diffs into events. History before the app existed comes from git (every committed version of BACKLOG.md).

export class DocsSource implements Adapter {
  id = 'docs';
  private root: string;
  private ctx: AppContext;
  private files: FileSource;
  private git: GitSource;
  constructor(ctx: AppContext, files: FileSource, git: GitSource) {
    this.ctx = ctx; this.files = files; this.git = git;
    this.root = ctx.config.project.root;
    ctx.sources.register('docs', 'docs', 'Authority documents & BACKLOG.md',
      'Reads CLAUDE.md, 00_RULES.md, BACKLOG.md, 00_BIBLE.md, 00_REFERENCES.md, VIBE_CODEX.md (by section - never whole into AI) and docs/archive (labelled ARCHIVE, never current truth). Backlog history before the app comes from committed versions of BACKLOG.md; uncommitted edits are dated by file mtime.');
  }

  async start(): Promise<void> {
    if (!existsSync(this.root)) { this.ctx.sources.set('docs', 'disconnected', 'Project root missing'); return; }
    await this.backfillBacklogHistory();
    this.refreshAll(true);
    this.files.onChange((c) => {
      if (this.isDoc(c.rel)) { try { this.refreshDoc(c.rel, false); } catch (e) { log.warn(`doc refresh ${c.rel}: ${(e as Error).message}`); } }
    });
  }
  async stop(): Promise<void> {}

  isDoc(rel: string): boolean {
    return this.ctx.config.project.authorityDocs.includes(rel) || (rel.startsWith('docs/') && rel.endsWith('.md'));
  }

  docList(): string[] {
    const out = this.ctx.config.project.authorityDocs.filter((d) => existsSync(join(this.root, d)));
    for (const sub of ['docs/archive', 'docs/handoffs']) {
      const d = join(this.root, sub);
      if (existsSync(d)) for (const f of readdirSync(d)) if (f.endsWith('.md')) out.push(`${sub}/${f}`);
    }
    return out;
  }

  refreshAll(initial: boolean): void {
    let n = 0;
    for (const rel of this.docList()) { try { this.refreshDoc(rel, initial); n++; } catch (e) { log.warn(`doc ${rel}: ${(e as Error).message}`); } }
    this.ctx.sources.success('docs', `${n} documents indexed`, n);
  }

  refreshDoc(rel: string, initial: boolean): void {
    const abs = join(this.root, rel);
    if (!existsSync(abs)) return;
    const text = readFileSync(abs, 'utf8');
    const sha = sha256(text);
    const last = this.ctx.db.get<{ sha256: string; content: string }>('SELECT sha256, content FROM doc_snapshots WHERE path = ? ORDER BY taken_at DESC LIMIT 1', rel);
    if (last?.sha256 === sha) return;
    const at = nowIso();
    const archive = rel.startsWith(this.ctx.config.project.archiveDir);
    this.ctx.db.run('INSERT OR IGNORE INTO doc_snapshots (id, path, sha256, taken_at, content) VALUES (?,?,?,?,?)', stableId('doc', rel, sha), rel, sha, at, text);
    // sections (level <= 3) replace the previous set for this path
    const secs = sections(text, rel === 'VIBE_CODEX.md' ? 2 : 3);
    this.ctx.db.tx(() => {
      for (const old of this.ctx.db.all<{ id: string }>('SELECT id FROM doc_sections WHERE path = ?', rel)) {
        const ex = this.ctx.db.get<{ rowid_fts: number }>("SELECT rowid_fts FROM search_refs WHERE kind = 'doc' AND ref = ?", old.id);
        if (ex) { this.ctx.db.run('DELETE FROM search_fts WHERE rowid = ?', ex.rowid_fts); this.ctx.db.run("DELETE FROM search_refs WHERE kind = 'doc' AND ref = ?", old.id); }
      }
      this.ctx.db.run('DELETE FROM doc_sections WHERE path = ?', rel);
      for (const s of secs) {
        const id = `${rel}#${s.anchor}-${s.ord}`;
        this.ctx.db.run('INSERT INTO doc_sections (id, path, snapshot_sha, ord, level, heading, anchor, status_tags, line_start, line_end, body) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
          id, rel, sha, s.ord, s.level, s.heading, s.anchor, j(s.tags), s.lineStart, s.lineEnd, s.body.slice(0, 100_000));
        indexSearch(this.ctx.db, 'doc', id, `${archive ? '[ARCHIVE] ' : ''}${rel} › ${s.heading}`, s.body, at);
      }
    });
    if (last && !initial) {
      const delta = lineDelta(last.content, text);
      this.ctx.events.emit({
        source: 'docs', sourceEventId: `${rel}:${sha}`, type: 'doc.changed', occurredAt: new Date(statSync(abs).mtimeMs).toISOString(),
        title: `${rel} changed (+${delta.added} −${delta.removed} lines)`, summary: archive ? 'ARCHIVE document - history, not current truth' : null,
        severity: 'notice', status: 'completed', provenance: 'OBSERVED', workstream: this.ctx.workstreamFor(rel),
        payload: { path: rel, sha256: sha, prevSha: last.sha256, ...delta, archive }, ref: { file: abs },
      });
    }
    if (rel === 'BACKLOG.md') this.ingestBacklog(text, sha, last ? (initial ? 'startup' : 'live') : 'first', abs);
    bus.publish('ingest', { doc: rel });
  }

  /** Replay every committed version of BACKLOG.md so ticks, additions and [DIRECTOR] answers have real dates. */
  async backfillBacklogHistory(): Promise<void> {
    const cur = this.ctx.db.get<{ value_json: string }>("SELECT value_json FROM cursors WHERE key = 'backlog.history'");
    const done = new Set(pj<string[]>(cur?.value_json, []));
    const r = await this.git.git(['log', '--reverse', '--format=%H%x09%cI%x09%an', '--', 'BACKLOG.md']);
    if (r.code !== 0) return;
    let prev: BacklogDoc | null = null;
    for (const line of r.stdout.split('\n').filter(Boolean)) {
      const [hash, cI, an] = line.split('\t');
      const show = await this.git.git(['show', `${hash}:BACKLOG.md`], 30_000);
      if (show.code !== 0) { prev = null; continue; }
      const doc = parseBacklog(show.stdout);
      if (!done.has(hash)) {
        this.diffBacklog(prev, doc, { at: new Date(cI).toISOString(), commit: hash, actor: an, provenance: 'OBSERVED', quiet: true, basis: `committed in ${hash.slice(0, 8)}` });
        done.add(hash);
      }
      prev = doc;
    }
    this.ctx.db.run("INSERT OR REPLACE INTO cursors (key, value_json, updated_at) VALUES ('backlog.history', ?, ?)", j([...done]), nowIso());
    this.lastCommittedBacklog = prev;
  }
  private lastCommittedBacklog: BacklogDoc | null = null;

  ingestBacklog(text: string, sha: string, mode: 'first' | 'startup' | 'live', abs: string): void {
    const doc = parseBacklog(text);
    const prevRows = this.ctx.db.all<Record<string, unknown>>('SELECT * FROM backlog_items WHERE present = 1');
    const prevDoc: BacklogDoc | null = prevRows.length ? rowsToDoc(prevRows) : this.lastCommittedBacklog;
    const mtime = new Date(statSync(abs).mtimeMs).toISOString();
    this.diffBacklog(prevDoc, doc, { at: mode === 'live' ? nowIso() : mtime, commit: null, actor: null, provenance: mode === 'live' ? 'OBSERVED' : 'INFERRED', quiet: mode !== 'live', basis: mode === 'live' ? 'working-tree edit observed live' : 'working-tree state at startup (time = file mtime)' });
    const now = nowIso();
    this.ctx.db.tx(() => {
      this.ctx.db.run('DELETE FROM backlog_sections');
      for (const s of doc.sections) {
        this.ctx.db.run('INSERT INTO backlog_sections (key, snapshot_sha, ord, kind, title, heading, status_note, proof_line, line) VALUES (?,?,?,?,?,?,?,?,?)',
          s.key, sha, s.ord, s.kind, s.title, s.heading, s.statusNote, s.proofLine, s.line);
      }
      const keys = new Set(doc.items.map((i) => i.key));
      for (const r of prevRows) if (!keys.has(String(r.key))) this.ctx.db.run('UPDATE backlog_items SET present = 0 WHERE key = ?', String(r.key));
      doc.items.forEach((it, idx) => {
        const old = this.ctx.db.get<{ first_seen: string; checked: number; checked_seen_at: string | null }>('SELECT first_seen, checked, checked_seen_at FROM backlog_items WHERE key = ?', it.key);
        const checkedSeen = it.checked ? (old?.checked ? old.checked_seen_at : this.tickDate(it.key) ?? now) : null;
        const sec = doc.sections.find((s) => s.key === it.sectionKey)!;
        this.ctx.db.run(`INSERT OR REPLACE INTO backlog_items (key, snapshot_sha, section_key, section_title, section_kind, ord, checked, title, text, cd, cd_open, cd_answered_on,
          proof, evidence_json, dates_json, hashes_json, line_start, line_end, first_seen, checked_seen_at, present) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`,
          it.key, sha, it.sectionKey, sec.title, sec.kind, idx, it.checked ? 1 : 0, it.title, it.text, it.cd ? 1 : 0, it.cdOpen ? 1 : 0, it.cdAnsweredOn,
          it.proof, j(it.evidence), j(it.dates), j(it.hashes), it.lineStart, it.lineEnd, old?.first_seen ?? now, checkedSeen);
        indexSearch(this.ctx.db, 'backlog', it.key, `${sec.code ?? sec.key} · ${it.title}`, it.text, null);
        for (const h of it.hashes) {
          const c = this.ctx.db.get<{ hash: string }>('SELECT hash FROM commits WHERE hash LIKE ?', `${h}%`);
          if (c) addLink(this.ctx.db, { kind: 'commit', id: c.hash }, { kind: 'backlog', id: it.key }, 'hash_in_backlog', `BACKLOG.md cites ${h}`);
        }
      });
      this.syncCdDecisions(doc);
    });
    bus.publish('board', { snapshot: sha });
  }

  private tickDate(key: string): string | null {
    const e = this.ctx.db.get<{ occurred_at: string }>("SELECT occurred_at FROM events WHERE type = 'backlog.ticked' AND json_extract(payload_json, '$.key') = ? ORDER BY occurred_at DESC LIMIT 1", key);
    return e?.occurred_at ?? null;
  }

  private diffBacklog(prev: BacklogDoc | null, next: BacklogDoc, meta: { at: string; commit: string | null; actor: string | null; provenance: 'OBSERVED' | 'INFERRED'; quiet: boolean; basis: string }): void {
    const before = new Map((prev?.items ?? []).map((i) => [i.key, i]));
    const emit = (type: string, it: BacklogItem, title: string, severity: 'info' | 'notice' | 'warning' = 'info', extra: Record<string, unknown> = {}) => {
      const ev = this.ctx.events.emit({
        source: 'backlog', sourceEventId: `${type}:${it.key}:${meta.commit ?? sha256(it.text).slice(0, 16)}`, type, occurredAt: meta.at, actor: meta.actor,
        title, summary: [it.proof ? `Proof: ${it.proof}` : null, meta.basis].filter(Boolean).join(' · '), severity, status: 'completed',
        provenance: meta.provenance, confidence: meta.provenance === 'OBSERVED' ? 1 : 0.8, workstream: it.sectionKey, quiet: meta.quiet,
        payload: { key: it.key, section: it.sectionKey, title: it.title, proof: it.proof, commit: meta.commit, ...extra },
        ref: meta.commit ? { commit: meta.commit, file: 'BACKLOG.md', line: it.lineStart } : { file: join(this.root, 'BACKLOG.md'), line: it.lineStart },
      });
      if (meta.commit) addLink(this.ctx.db, { kind: 'commit', id: meta.commit }, { kind: 'backlog', id: it.key }, 'backlog_diff', type);
      addLink(this.ctx.db, { kind: 'event', id: ev.id }, { kind: 'backlog', id: it.key }, 'backlog_diff', type);
    };
    if (!prev) {
      for (const it of next.items) if (it.checked) emit('backlog.ticked', it, `Ticked: ${it.title}`, 'notice', { firstSeenChecked: true });
      return;
    }
    for (const it of next.items) {
      const b = before.get(it.key);
      if (!b) { emit('backlog.added', it, `Added to ${it.sectionKey}: ${it.title}`, 'info', { checked: it.checked }); if (it.checked) emit('backlog.ticked', it, `Ticked: ${it.title}`, 'notice'); continue; }
      if (!b.checked && it.checked) emit('backlog.ticked', it, `Ticked: ${it.title}`, 'notice');
      if (b.checked && !it.checked) emit('backlog.unticked', it, `Unticked: ${it.title}`, 'warning');
      if (!b.cdOpen && it.cdOpen) emit('backlog.cd_open', it, `Needs DIRECTOR: ${it.title}`, 'warning');
      if (it.cdAnswers.length > b.cdAnswers.length) emit('backlog.cd_answered', it, `DIRECTOR answered: ${it.title}`, 'notice', { answer: it.cdAnswers[it.cdAnswers.length - 1] });
      if (b.sectionKey !== it.sectionKey) emit('backlog.moved', it, `Moved ${b.sectionKey} → ${it.sectionKey}: ${it.title}`);
    }
    const nextKeys = new Set(next.items.map((i) => i.key));
    for (const b of prev.items) if (!nextKeys.has(b.key)) emit('backlog.removed', b, `Removed or retitled: ${b.title}`, 'info');
  }

  private syncCdDecisions(doc: BacklogDoc): void {
    const open = new Set<string>();
    for (const it of doc.items) {
      if (!it.cd) continue;
      const id = `backlog:${it.key}`;
      const existing = this.ctx.db.get<{ id: string }>('SELECT id FROM decisions WHERE id = ?', id);
      const status = it.cdOpen ? 'open' : 'answered_in_file';
      if (it.cdOpen) open.add(id);
      const question = `${it.title}`;
      if (!existing) {
        this.ctx.db.run('INSERT INTO decisions (id, origin, source_ref_json, raised_at, question, recommendation, options_json, tags_json, context, status, present, first_seen) VALUES (?,?,?,?,?,?,?,?,?,?,1,?)',
          id, 'backlog_cd', j({ file: 'BACKLOG.md', line: it.lineStart, item: it.key }), it.dates[0] ?? null, question, null, j([]), j(askFirstTags(it.text)), it.text, status, nowIso());
      } else {
        this.ctx.db.run('UPDATE decisions SET status = CASE WHEN status = ? THEN status ELSE ? END, context = ?, source_ref_json = ?, present = 1 WHERE id = ?',
          'exported', status, it.text, j({ file: 'BACKLOG.md', line: it.lineStart, item: it.key, answers: it.cdAnswers }), id);
      }
      indexSearch(this.ctx.db, 'decision', id, `[DIRECTOR] ${question}`, it.text, it.dates[0] ?? null);
    }
    this.ctx.db.run("UPDATE decisions SET present = 0 WHERE origin = 'backlog_cd' AND id NOT IN (" + [...doc.items.filter((i) => i.cd).map((i) => `'backlog:${i.key.replace(/'/g, "''")}'`), "''"].join(',') + ')');
    bus.publish('decision', { open: open.size });
  }
}

function rowsToDoc(rows: Array<Record<string, unknown>>): BacklogDoc {
  return {
    eol: '\n', sections: [],
    items: rows.map((r) => ({
      key: String(r.key), sectionKey: String(r.section_key), ord: Number(r.ord), checked: !!r.checked, title: String(r.title), text: String(r.text),
      cd: !!r.cd, cdOpen: !!r.cd_open, cdAnsweredOn: (r.cd_answered_on as string) ?? null, cdAnswers: pj<{ answers?: string[] }>(null, {}).answers ?? countAnswers(String(r.text)),
      proof: (r.proof as string) ?? null, evidence: pj(r.evidence_json, []), dates: pj(r.dates_json, []), hashes: pj(r.hashes_json, []),
      lineStart: Number(r.line_start), lineEnd: Number(r.line_end),
    })),
  };
}
function countAnswers(text: string): string[] { return [...text.matchAll(/\[DIRECTOR\]\s*ANSWERED/g)].map(() => ''); }

export function lineDelta(a: string, b: string): { added: number; removed: number } {
  const A = new Map<string, number>();
  for (const l of a.split(/\r?\n/)) A.set(l, (A.get(l) ?? 0) + 1);
  let added = 0;
  for (const l of b.split(/\r?\n/)) { const n = A.get(l) ?? 0; if (n > 0) A.set(l, n - 1); else added++; }
  let removed = 0;
  for (const n of A.values()) removed += n;
  return { added, removed };
}
