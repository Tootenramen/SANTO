import { z } from 'zod';
import MarkdownIt from 'markdown-it';
import { join } from 'node:path';
import type { Router } from './router.ts';
import { parse, HttpError } from './router.ts';
import type { Services } from '../main.ts';
import { toApiEvent, linksFor, indexSearch, unindexSearch, addLink, type EventRow } from '../core/events.ts';
import { decisions, deriveColumn, orderedItems, milestoneProgress, nextLine, blockedReason, claimMatches, resolveTz, localDate, dayRange, latestNightly, nextSteps } from '../core/insights.ts';
import { sections, tableRows } from '../parsers/markdown.ts';
import { stableId } from '../core/hash.ts';
import { redactText } from '../core/redact.ts';
import { nowIso, j, pj } from '../db/db.ts';
import { bus } from '../core/bus.ts';

const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });
const defaultLink = md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => { tokens[idx].attrSet('rel', 'noopener noreferrer'); tokens[idx].attrSet('target', '_blank'); return defaultLink(tokens, idx, options, env, self); };
// scrollable code blocks and tables must be reachable by keyboard (axe: scrollable-region-focusable)
for (const rule of ['fence', 'code_block'] as const) {
  const base = md.renderer.rules[rule]!;
  md.renderer.rules[rule] = (tokens, idx, options, env, self) => base(tokens, idx, options, env, self).replace(/^<pre>/, '<pre tabindex="0">');
}
md.renderer.rules.table_open = () => '<table tabindex="0">\n';

const DEFAULT_COLUMNS = [
  ['backlog', 'Backlog'], ['ready', 'Ready'], ['in_progress', 'In Progress'], ['blocked', 'Blocked'], ['needs_cd', 'Needs DIRECTOR'], ['review', 'Review'], ['done', 'Done'],
] as const;

export function registerWork(r: Router, s: Services): void {
  const { db } = s.ctx;
  const tz = () => resolveTz(s.config.timezone);

  // ============================================================ GIT
  r.get('/api/git/summary', () => ({ branches: s.git.branches, worktrees: s.git.worktrees, remotes: s.git.remotes, lfs: s.git.lfsVersion, tree: s.git.summaryTree(), commits: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM commits')!.n }));

  r.get('/api/git/commits', ({ query }) => {
    const limit = Math.min(1000, Number(query.get('limit') || 300));
    const path = query.get('path');
    const rows = path
      ? db.all<Record<string, unknown>>('SELECT c.* FROM commits c JOIN commit_files f ON f.hash = c.hash WHERE f.path = ? OR f.path LIKE ? ORDER BY c.committed_at DESC LIMIT ?', path, `${path}/%`, limit)
      : db.all<Record<string, unknown>>('SELECT * FROM commits ORDER BY committed_at DESC LIMIT ?', limit);
    const nightliesByCommit = new Map<string, Array<{ id: string; verdict: string | null }>>();
    for (const n of db.all<{ id: string; verdict: string | null; commit_ref: string | null }>("SELECT id, verdict, commit_ref FROM harness_runs WHERE kind = 'nightly' AND commit_ref IS NOT NULL")) {
      const c = rows.find((x) => String(x.hash).startsWith(n.commit_ref!));
      if (c) { const a = nightliesByCommit.get(String(c.hash)) ?? []; a.push({ id: n.id, verdict: n.verdict }); nightliesByCommit.set(String(c.hash), a); }
    }
    return { commits: rows.map((c) => ({ ...c, body: undefined, parents: String(c.parents || '').split(' ').filter(Boolean), nightlies: nightliesByCommit.get(String(c.hash)) ?? [], backlogLinks: db.get<{ n: number }>("SELECT COUNT(*) AS n FROM links WHERE from_kind = 'commit' AND from_id = ? AND to_kind = 'backlog'", String(c.hash))!.n })) };
  });

  r.get('/api/git/commits/:hash', async ({ params }) => {
    if (!/^[0-9a-f]{7,40}$/.test(params.hash)) throw new HttpError(400, 'bad_hash', 'invalid hash');
    const c = db.get<Record<string, unknown>>('SELECT * FROM commits WHERE hash LIKE ?', `${params.hash}%`);
    if (!c) throw new HttpError(404, 'not_found', 'Commit not indexed');
    const hash = String(c.hash);
    const files = db.all<Record<string, unknown>>('SELECT * FROM commit_files WHERE hash = ? ORDER BY is_lfs, path LIMIT 2000', hash);
    const links = linksFor(db, 'commit', hash);
    const backlog = links.filter((l) => l.to_kind === 'backlog').map((l) => ({ ...l, item: db.get('SELECT key, title, section_key, checked, proof FROM backlog_items WHERE key = ?', l.to_id) }));
    const nightlies = db.all<Record<string, unknown>>("SELECT id, stamp, verdict, passed, failed, occurred_at, folder FROM harness_runs WHERE kind = 'nightly' AND commit_ref IS NOT NULL AND ? LIKE commit_ref || '%'", hash);
    const folders = links.filter((l) => l.to_kind === 'evidence_folder').map((l) => l.to_id);
    // visuals: ONLY real captures tied by evidence (nightly run at this tree, or an evidence folder named in the message)
    const visuals: Array<Record<string, unknown>> = [];
    for (const n of nightlies) {
      for (const a of db.all<Record<string, unknown>>("SELECT id, path, width, height, suspect, suspect_reason, captured_at, folder FROM artifacts WHERE present = 1 AND kind IN ('still','contact_sheet') AND folder = ?", `nightly/${n.stamp}`)) visuals.push({ ...a, tie: `nightly ${n.stamp} ran with the working tree at this commit (RESULTS.md)` });
    }
    for (const f of folders) for (const a of db.all<Record<string, unknown>>("SELECT id, path, width, height, suspect, suspect_reason, captured_at, folder FROM artifacts WHERE present = 1 AND kind IN ('still','contact_sheet') AND (folder = ? OR folder LIKE ?) LIMIT 60", f, `${f}/%`)) visuals.push({ ...a, tie: `commit message names the evidence folder ${f}` });
    // before/after only for a TRUE pair: the same capture slot in the previous nightly
    const pairs: Array<Record<string, unknown>> = [];
    for (const n of nightlies) {
      const prev = db.get<{ stamp: string; commit_ref: string }>("SELECT stamp, commit_ref FROM harness_runs WHERE kind = 'nightly' AND stamp < ? AND commit_ref IS NOT NULL AND commit_ref <> ? ORDER BY stamp DESC LIMIT 1", String(n.stamp), String(hash).slice(0, 8));
      if (!prev) continue;
      for (const a of db.all<{ id: string; path: string; width: number; height: number }>("SELECT id, path, width, height FROM artifacts WHERE folder = ? AND kind = 'still' AND present = 1", `nightly/${n.stamp}`)) {
        const name = a.path.split(/[\\/]/).pop();
        const b = db.get<{ id: string; width: number; height: number }>("SELECT id, width, height FROM artifacts WHERE folder = ? AND path LIKE ? AND present = 1", `nightly/${prev.stamp}`, `%${name}`);
        if (b && b.width === a.width && b.height === a.height) pairs.push({ before: b.id, after: a.id, slot: name, beforeNightly: prev.stamp, afterNightly: n.stamp, method: 'same capture slot and resolution in consecutive nightlies with different commits' });
      }
    }
    return { commit: c, files, backlog, nightlies, evidenceFolders: folders, visuals, pairs, links };
  });

  r.get('/api/git/commits/:hash/diff', async ({ params, query }) => {
    try { return await s.git.diff(params.hash, query.get('path') || ''); } catch (e) { throw new HttpError(400, 'diff', (e as Error).message); }
  });
  r.get('/api/git/commits/:hash/lfs', async ({ params, query }) => {
    if (!/^[0-9a-f]{7,40}$/.test(params.hash)) throw new HttpError(400, 'bad_hash', 'invalid hash');
    return { pointer: await s.git.lfsPointer(params.hash, query.get('path') || '') };
  });
  r.get('/api/git/tree', () => ({ tree: s.git.summaryTree(), claims: s.locks.snapshot().items.filter((l) => l.kind === 'claim') }));
  r.get('/api/git/tree/diff', async ({ query }) => { try { return await s.git.workingDiff(query.get('path') || ''); } catch (e) { throw new HttpError(400, 'diff', (e as Error).message); } });
  r.get('/api/git/file-history', ({ query }) => {
    const p = query.get('path') || '';
    return { path: p, commits: db.all('SELECT c.hash, c.subject, c.author_name, c.committed_at, f.additions, f.deletions, f.is_binary, f.is_lfs FROM commit_files f JOIN commits c ON c.hash = f.hash WHERE f.path = ? ORDER BY c.committed_at DESC LIMIT 200', p), state: db.get('SELECT * FROM file_state WHERE path = ?', p), events: db.all<EventRow>("SELECT * FROM events WHERE source_id = 'files' AND json_extract(payload_json, '$.path') = ? ORDER BY occurred_at DESC LIMIT 50", p).map(toApiEvent) };
  });

  // ============================================================ BOARD
  const ensureColumns = () => {
    if (!db.get<{ n: number }>('SELECT COUNT(*) AS n FROM board_columns')!.n) DEFAULT_COLUMNS.forEach(([id, title], i) => db.run('INSERT INTO board_columns (id, title, ord, custom) VALUES (?,?,?,0)', id, title, i));
  };
  r.get('/api/board', () => {
    ensureColumns();
    const claims = s.locks.snapshot().items;
    const secs = db.all('SELECT * FROM backlog_sections ORDER BY ord');
    const items = orderedItems(db).map((it) => {
      const meta = db.get<Record<string, unknown>>('SELECT * FROM card_meta WHERE item_key = ?', it.key);
      const derived = deriveColumn(it, claims);
      const commits = db.all<{ hash: string; subject: string; method: string }>("SELECT c.hash, c.subject, l.method FROM links l JOIN commits c ON c.hash = l.from_id WHERE l.from_kind = 'commit' AND l.to_kind = 'backlog' AND l.to_id = ? GROUP BY c.hash", it.key);
      return {
        key: it.key, section: it.section_key, sectionTitle: it.section_title, sectionKind: it.section_kind, ord: it.ord, checked: !!it.checked, title: it.title, text: it.text,
        cd: !!it.cd, cdOpen: !!it.cd_open, cdAnsweredOn: it.cd_answered_on, proof: it.proof, evidence: pj<string[]>(it.evidence_json, []), dates: pj<string[]>(it.dates_json, []),
        line: it.line_start, lineEnd: it.line_end, next: nextLine(it.text), blocked: blockedReason(it.text), tickedSeenAt: it.checked_seen_at,
        derivedColumn: derived.column, derivedBasis: derived.basis, column: (meta?.column_id as string) ?? derived.column, columnIsAppOnly: !!meta?.column_id && meta.column_id !== derived.column,
        labels: pj<string[]>(meta?.labels_json, []), notes: (meta?.notes as string) ?? '', owner: (meta?.owner as string) ?? inferOwner(it.text, claimMatches(it, claims)), ownerIsAppOnly: !!meta?.owner,
        deps: pj<string[]>(meta?.deps_json, []), claims: claimMatches(it, claims).map((m) => ({ path: m.claim.path, holder: m.claim.holder, overlap: m.overlap })), commits,
      };
    });
    return { sections: secs, items, columns: db.all('SELECT * FROM board_columns ORDER BY ord'), filters: db.all('SELECT * FROM saved_filters WHERE view = ? ORDER BY created_at', 'board'), note: 'Cards are BACKLOG.md. Column, labels, notes, owner and dependencies are app-only unless written back through a gated action.' };
  });

  r.patch('/api/board/cards/:key', ({ params, body }) => {
    const b = parse(z.object({ column: z.string().max(40).nullable().optional(), labels: z.array(z.string().max(40)).max(20).optional(), notes: z.string().max(20_000).optional(), owner: z.string().max(60).nullable().optional(), deps: z.array(z.string().max(200)).max(30).optional() }), body);
    if (!db.get('SELECT key FROM backlog_items WHERE key = ?', params.key)) throw new HttpError(404, 'not_found', 'No such backlog item');
    const cur = db.get<Record<string, unknown>>('SELECT * FROM card_meta WHERE item_key = ?', params.key) ?? {};
    const at = nowIso();
    const next = { column_id: cur.column_id ?? null, labels_json: cur.labels_json ?? '[]', notes: cur.notes ?? '', owner: cur.owner ?? null, deps_json: cur.deps_json ?? '[]' } as Record<string, unknown>;
    const change = (field: string, col: string, val: unknown) => { const old = next[col]; if (JSON.stringify(old) === JSON.stringify(val)) return; db.run('INSERT INTO card_history (item_key, at, field, old_value, new_value) VALUES (?,?,?,?,?)', params.key, at, field, old === null || old === undefined ? null : String(old), val === null ? null : String(val)); next[col] = val; };
    if (b.column !== undefined) { if (b.column !== null && !db.get('SELECT id FROM board_columns WHERE id = ?', b.column)) throw new HttpError(400, 'column', 'unknown column'); change('column', 'column_id', b.column); }
    if (b.labels) change('labels', 'labels_json', j(b.labels));
    if (b.notes !== undefined) change('notes', 'notes', b.notes);
    if (b.owner !== undefined) change('owner', 'owner', b.owner);
    if (b.deps) change('deps', 'deps_json', j(b.deps));
    db.run('INSERT OR REPLACE INTO card_meta (item_key, column_id, labels_json, notes, owner, deps_json, updated_at) VALUES (?,?,?,?,?,?,?)', params.key, next.column_id as string | null, next.labels_json as string, next.notes as string, next.owner as string | null, next.deps_json as string, at);
    if (b.notes) indexSearch(db, 'cardnote', params.key, `Card note: ${params.key}`, b.notes, at);
    bus.publish('board', { card: params.key });
    return { ok: true };
  });

  r.get('/api/board/history', ({ query }) => ({ history: query.get('key') ? db.all('SELECT * FROM card_history WHERE item_key = ? ORDER BY id DESC LIMIT 200', query.get('key')!) : db.all('SELECT * FROM card_history ORDER BY id DESC LIMIT 200') }));

  r.post('/api/board/undo', ({ body }) => {
    const b = parse(z.object({ historyId: z.number().int().optional() }), body);
    const h = b.historyId ? db.get<Record<string, unknown>>('SELECT * FROM card_history WHERE id = ? AND undone = 0', b.historyId) : db.get<Record<string, unknown>>('SELECT * FROM card_history WHERE undone = 0 ORDER BY id DESC LIMIT 1');
    if (!h) throw new HttpError(404, 'nothing', 'Nothing to undo');
    const col = ({ column: 'column_id', labels: 'labels_json', notes: 'notes', owner: 'owner', deps: 'deps_json' } as Record<string, string>)[String(h.field)];
    db.run(`UPDATE card_meta SET ${col} = ?, updated_at = ? WHERE item_key = ?`, (h.old_value as string) ?? null, nowIso(), String(h.item_key));
    db.run('UPDATE card_history SET undone = 1 WHERE id = ?', Number(h.id));
    bus.publish('board', { card: h.item_key });
    return { undone: h };
  });

  r.post('/api/board/columns', ({ body }) => {
    const b = parse(z.object({ title: z.string().min(1).max(40) }), body);
    const id = `custom_${stableId(b.title, nowIso()).slice(0, 8)}`;
    const ord = db.get<{ m: number }>('SELECT COALESCE(MAX(ord), 0) + 1 AS m FROM board_columns')!.m;
    db.run('INSERT INTO board_columns (id, title, ord, custom) VALUES (?,?,?,1)', id, b.title, ord);
    return { id };
  });
  r.delete('/api/board/columns/:id', ({ params }) => {
    const c = db.get<{ custom: number }>('SELECT custom FROM board_columns WHERE id = ?', params.id);
    if (!c?.custom) throw new HttpError(400, 'builtin', 'Only custom columns can be removed');
    db.run('UPDATE card_meta SET column_id = NULL WHERE column_id = ?', params.id);
    db.run('DELETE FROM board_columns WHERE id = ?', params.id);
    return { ok: true };
  });
  r.post('/api/filters', ({ body }) => {
    const b = parse(z.object({ view: z.string().max(30), name: z.string().min(1).max(60), query: z.record(z.string(), z.unknown()) }), body);
    const id = stableId(b.view, b.name, nowIso()).slice(0, 12);
    db.run('INSERT INTO saved_filters (id, view, name, query_json, created_at) VALUES (?,?,?,?,?)', id, b.view, b.name, j(b.query), nowIso());
    return { id };
  });
  r.get('/api/filters', ({ query }) => ({ filters: db.all('SELECT * FROM saved_filters WHERE view = ? ORDER BY created_at', query.get('view') || 'board') }));
  r.delete('/api/filters/:id', ({ params }) => { db.run('DELETE FROM saved_filters WHERE id = ?', params.id); return { ok: true }; });

  // ============================================================ DECISIONS
  r.get('/api/decisions', () => {
    const all = decisions(db, 'all');
    const open = new Set(decisions(db, 'open').map((d) => d.id));
    return { decisions: all.map((d) => ({ ...d, waiting: open.has(d.id) })), askFirst: ['feel', 'deletion', 'money', 'publishing', 'art-direction', 'human-judgement'], tagNote: 'ASK FIRST tags are INFERRED by keyword from the decision text (00_RULES ASK FIRST list).' };
  });
  r.post('/api/decisions/:id/answer', ({ params, body }) => {
    const b = parse(z.object({ answer: z.string().min(1).max(4000), rationale: z.string().max(8000).optional() }), body);
    const d = db.get<{ id: string; question: string }>('SELECT id, question FROM decisions WHERE id = ?', params.id);
    if (!d) throw new HttpError(404, 'not_found', 'No such decision');
    const at = nowIso();
    db.run('INSERT INTO decision_answers (decision_id, at, answer, rationale) VALUES (?,?,?,?)', d.id, at, b.answer, b.rationale ?? null);
    const jid = stableId('decision-journal', d.id, at);
    db.run('INSERT INTO journal (id, kind, title, body, author, author_kind, created_at, updated_at, occurred_at, workstream, tags_json, refs_json, rev) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)',
      jid, 'decision', `Decision: ${d.question.slice(0, 140)}`, `**Answer:** ${b.answer}${b.rationale ? `\n\n**Rationale:** ${b.rationale}` : ''}`, 'DIRECTOR', 'human', at, at, at, 'Decisions', j(['decision']), j([{ kind: 'decision', id: d.id }]));
    db.run('INSERT INTO journal_revisions (journal_id, rev, at, title, body, author, author_kind, reason) VALUES (?,?,?,?,?,?,?,?)', jid, 1, at, `Decision: ${d.question.slice(0, 140)}`, b.answer, 'DIRECTOR', 'human', 'created from decision answer');
    indexSearch(db, 'journal', jid, `Decision: ${d.question}`, `${b.answer}\n${b.rationale ?? ''}`, at);
    s.ctx.events.emit({ source: 'app', sourceEventId: `answer:${d.id}:${at}`, type: 'decision.answered', occurredAt: at, actor: 'DIRECTOR', title: `DIRECTOR answered: ${d.question.slice(0, 120)}`, summary: b.answer.slice(0, 300), severity: 'notice', status: 'completed', provenance: 'MANUAL', payload: { decisionId: d.id, journalId: jid, exported: false }, workstream: 'Decisions' });
    bus.publish('decision', { answered: d.id });
    return { ok: true, journalId: jid, note: 'Recorded in Mission Control. Writing it into the project (BACKLOG.md or the decisions inbox) is a separate, gated action.' };
  });
  r.post('/api/decisions', ({ body }) => {
    const b = parse(z.object({ question: z.string().min(3).max(1000), context: z.string().max(8000).optional(), recommendation: z.string().max(1000).optional() }), body);
    const id = `manual:${stableId(b.question, nowIso()).slice(0, 12)}`;
    db.run('INSERT INTO decisions (id, origin, source_ref_json, raised_at, question, recommendation, options_json, tags_json, context, status, present, first_seen) VALUES (?,?,?,?,?,?,?,?,?,?,1,?)', id, 'manual', j({ note: 'entered in Mission Control' }), nowIso(), b.question, b.recommendation ?? null, '[]', '[]', b.context ?? null, 'open', nowIso());
    indexSearch(db, 'decision', id, b.question, b.context ?? '', nowIso());
    return { id };
  });

  // ============================================================ JOURNAL
  const JournalBody = z.object({
    kind: z.enum(['progress', 'idea', 'decision', 'blocker', 'question', 'playtest', 'reference', 'intention', 'lesson', 'setback', 'summary', 'chapter', 'note']),
    title: z.string().min(1).max(300), body: z.string().max(100_000).default(''), occurredAt: z.string().datetime().optional(), workstream: z.string().max(60).nullable().optional(),
    tags: z.array(z.string().max(40)).max(30).default([]), refs: z.array(z.object({ kind: z.string().max(30), id: z.string().max(300) })).max(50).default([]),
    buildRef: z.string().max(80).optional(), authorKind: z.enum(['human', 'ai', 'system']).default('human'),
  });
  r.get('/api/journal', ({ query }) => {
    const where = ['deleted_at IS NULL'];
    const p: string[] = [];
    if (query.get('kind')) { where.push('kind = ?'); p.push(query.get('kind')!); }
    if (query.get('from')) { where.push('occurred_at >= ?'); p.push(query.get('from')!); }
    if (query.get('to')) { where.push('occurred_at < ?'); p.push(query.get('to')!); }
    if (query.get('workstream')) { where.push('workstream = ?'); p.push(query.get('workstream')!); }
    if (query.get('q')) { where.push("id IN (SELECT ref FROM search_fts WHERE kind = 'journal' AND search_fts MATCH ?)"); p.push(query.get('q')!.split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '')}"*`).join(' AND ')); }
    return { entries: db.all(`SELECT * FROM journal WHERE ${where.join(' AND ')} ORDER BY occurred_at DESC LIMIT 500`, ...p).map(journalOut) };
  });
  r.post('/api/journal', ({ body }) => {
    const b = parse(JournalBody, body);
    const at = nowIso();
    const id = stableId('journal', b.title, at);
    const refs = b.buildRef ? [...b.refs, { kind: 'build', id: b.buildRef }] : b.refs;
    if (b.kind === 'reference' && !b.tags.includes('REFERENCE - never in Content')) b.tags.push('REFERENCE - never in Content');
    db.run('INSERT INTO journal (id, kind, title, body, author, author_kind, created_at, updated_at, occurred_at, workstream, tags_json, refs_json, rev) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1)',
      id, b.kind, b.title, b.body, b.authorKind === 'human' ? 'DIRECTOR' : b.authorKind, b.authorKind, at, at, b.occurredAt ?? at, b.workstream ?? null, j(b.tags), j(refs));
    db.run('INSERT INTO journal_revisions (journal_id, rev, at, title, body, author, author_kind, reason) VALUES (?,?,?,?,?,?,?,?)', id, 1, at, b.title, b.body, 'DIRECTOR', b.authorKind, 'created');
    indexSearch(db, 'journal', id, b.title, `${b.body}\n${b.tags.join(' ')}`, b.occurredAt ?? at);
    for (const ref of refs) addLink(db, { kind: 'journal', id }, { kind: ref.kind, id: ref.id }, 'manual');
    s.ctx.events.emit({ source: 'app', sourceEventId: `journal:${id}`, type: `journal.${b.kind}`, occurredAt: b.occurredAt ?? at, actor: 'DIRECTOR', title: `Journal (${b.kind}): ${b.title}`, severity: b.kind === 'blocker' ? 'warning' : 'notice', status: 'completed', provenance: 'MANUAL', payload: { journalId: id }, workstream: b.workstream ?? null });
    bus.publish('journal', { id });
    return { id };
  });
  r.put('/api/journal/:id', ({ params, body }) => {
    const b = parse(JournalBody.partial().extend({ reason: z.string().max(200).optional() }), body);
    const cur = db.get<Record<string, unknown>>('SELECT * FROM journal WHERE id = ? AND deleted_at IS NULL', params.id);
    if (!cur) throw new HttpError(404, 'not_found', 'No such entry');
    const at = nowIso();
    const rev = Number(cur.rev) + 1;
    const title = b.title ?? String(cur.title);
    const text = b.body ?? String(cur.body);
    db.run('UPDATE journal SET kind = ?, title = ?, body = ?, updated_at = ?, occurred_at = ?, workstream = ?, tags_json = ?, refs_json = ?, rev = ? WHERE id = ?',
      b.kind ?? String(cur.kind), title, text, at, b.occurredAt ?? String(cur.occurred_at), b.workstream !== undefined ? b.workstream : (cur.workstream as string | null), b.tags ? j(b.tags) : (cur.tags_json as string), b.refs ? j(b.refs) : (cur.refs_json as string), rev, params.id);
    db.run('INSERT INTO journal_revisions (journal_id, rev, at, title, body, author, author_kind, reason) VALUES (?,?,?,?,?,?,?,?)', params.id, rev, at, title, text, 'DIRECTOR', 'human', b.reason ?? 'edited');
    indexSearch(db, 'journal', params.id, title, text, b.occurredAt ?? String(cur.occurred_at));
    bus.publish('journal', { id: params.id });
    return { id: params.id, rev };
  });
  r.delete('/api/journal/:id', ({ params, query }) => {
    if (query.get('confirm') !== 'yes') throw new HttpError(400, 'confirm', 'Pass ?confirm=yes. Deletion hides the entry; its revision history is kept.');
    const cur = db.get<{ rev: number; title: string; body: string }>('SELECT rev, title, body FROM journal WHERE id = ?', params.id);
    if (!cur) throw new HttpError(404, 'not_found', 'No such entry');
    db.run('UPDATE journal SET deleted_at = ? WHERE id = ?', nowIso(), params.id);
    db.run('INSERT INTO journal_revisions (journal_id, rev, at, title, body, author, author_kind, reason) VALUES (?,?,?,?,?,?,?,?)', params.id, cur.rev + 1, nowIso(), cur.title, cur.body, 'DIRECTOR', 'human', 'deleted (hidden; restorable)');
    unindexSearch(db, 'journal', params.id);
    return { ok: true };
  });
  r.get('/api/journal/:id/revisions', ({ params }) => ({ revisions: db.all('SELECT * FROM journal_revisions WHERE journal_id = ? ORDER BY rev DESC', params.id) }));
  r.post('/api/journal/:id/restore', ({ params, body }) => {
    const b = parse(z.object({ rev: z.number().int() }), body);
    const rv = db.get<{ title: string; body: string }>('SELECT title, body FROM journal_revisions WHERE journal_id = ? AND rev = ?', params.id, b.rev);
    const cur = db.get<{ rev: number; occurred_at: string }>('SELECT rev, occurred_at FROM journal WHERE id = ?', params.id);
    if (!rv || !cur) throw new HttpError(404, 'not_found', 'No such revision');
    const at = nowIso();
    db.run('UPDATE journal SET title = ?, body = ?, deleted_at = NULL, updated_at = ?, rev = ? WHERE id = ?', rv.title, rv.body, at, cur.rev + 1, params.id);
    db.run('INSERT INTO journal_revisions (journal_id, rev, at, title, body, author, author_kind, reason) VALUES (?,?,?,?,?,?,?,?)', params.id, cur.rev + 1, at, rv.title, rv.body, 'DIRECTOR', 'human', `restored revision ${b.rev}`);
    indexSearch(db, 'journal', params.id, rv.title, rv.body, cur.occurred_at);
    return { ok: true };
  });

  r.get('/api/journal/daily', ({ query }) => {
    const date = query.get('date') || localDate(nowIso(), tz());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'date', 'date must be YYYY-MM-DD');
    return dailySummary(s, date);
  });

  r.get('/api/journal/workstreams', () => {
    const rows = db.all<{ workstream: string; n: number; last: string }>("SELECT workstream, COUNT(*) AS n, MAX(occurred_at) AS last FROM events WHERE workstream IS NOT NULL GROUP BY workstream ORDER BY last DESC LIMIT 30");
    const claims = s.locks.snapshot().items;
    return {
      workstreams: rows.map((w) => {
        const lastEvents = db.all<EventRow>("SELECT * FROM events WHERE workstream = ? ORDER BY occurred_at DESC LIMIT 5", w.workstream).map(toApiEvent);
        const intention = db.get<Record<string, unknown>>("SELECT id, title, body, occurred_at FROM journal WHERE deleted_at IS NULL AND kind = 'intention' AND workstream = ? ORDER BY occurred_at DESC LIMIT 1", w.workstream);
        const items = db.all<{ key: string; title: string; text: string; checked: number }>('SELECT key, title, text, checked FROM backlog_items WHERE present = 1 AND section_key = ? AND checked = 0 ORDER BY ord LIMIT 3', w.workstream);
        const held = claims.filter((c) => c.path && s.ctx.workstreamFor(c.path) === w.workstream);
        return {
          workstream: w.workstream, events: w.n, lastActivity: w.last, lastEvents, intention: intention ?? null, openItems: items.map((i) => ({ key: i.key, title: i.title, next: nextLine(i.text) })), held,
          leftOff: lastEvents[0] ? `${lastEvents[0].title} (${lastEvents[0].occurredAt})` : null,
          resume: [intention ? `Your intention: ${intention.title}` : null, ...items.map((i) => nextLine(i.text) ? `${i.title}: ${nextLine(i.text)}` : null), held.length ? `Checked out: ${held.map((h) => `${h.path} by ${h.holder}`).join(', ')}` : null].filter(Boolean),
        };
      }),
      handoffs: db.all<EventRow>("SELECT * FROM events WHERE type = 'handoff.prompt' ORDER BY occurred_at DESC LIMIT 5").map(toApiEvent),
    };
  });

  r.get('/api/journal/weekly', () => {
    const rows = db.all<{ occurred_at: string; type: string }>("SELECT occurred_at, type FROM events WHERE type IN ('git.commit','backlog.ticked','nightly.green','nightly.red','decision.answered','memory.changed','harness.soak','harness.verify') OR type LIKE 'journal.%'");
    const weeks: Record<string, Record<string, number>> = {};
    for (const r2 of rows) {
      const d = new Date(localDate(r2.occurred_at, tz()) + 'T00:00:00Z');
      const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400_000).toISOString().slice(0, 10);
      const k = r2.type.startsWith('journal.') ? 'journal' : r2.type;
      (weeks[monday] ??= {})[k] = (weeks[monday]?.[k] ?? 0) + 1;
    }
    return { tz: tz(), weeks: Object.entries(weeks).sort((a, b) => b[0].localeCompare(a[0])).map(([week, counts]) => ({ week, counts })) };
  });

  r.get('/api/journal/eras', () => {
    const manual = db.all("SELECT * FROM journal WHERE kind = 'chapter' AND deleted_at IS NULL ORDER BY occurred_at");
    const bySection = db.all<{ section: string; first: string; last: string; n: number }>("SELECT json_extract(payload_json, '$.section') AS section, MIN(occurred_at) AS first, MAX(occurred_at) AS last, COUNT(*) AS n FROM events WHERE type = 'backlog.ticked' GROUP BY section ORDER BY first");
    const firstCommit = db.get<{ t: string; subject: string }>('SELECT committed_at AS t, subject FROM commits ORDER BY committed_at LIMIT 1');
    return { manual, computed: bySection.map((b) => ({ ...b, basis: 'first and last backlog tick in this section (from committed BACKLOG.md history)' })), firstCommit };
  });

  r.get('/api/journal/export', ({ query, res }) => {
    const fmt = query.get('format') === 'json' ? 'json' : 'md';
    const entries = db.all<Record<string, unknown>>('SELECT * FROM journal WHERE deleted_at IS NULL ORDER BY occurred_at');
    if (fmt === 'json') {
      const out = entries.map((e) => ({ ...journalOut(e), revisions: db.all('SELECT rev, at, title, body, author, author_kind, reason FROM journal_revisions WHERE journal_id = ? ORDER BY rev', String(e.id)) }));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="project-journal-${localDate(nowIso(), tz())}.json"` });
      res.end(JSON.stringify({ exportedAt: nowIso(), timezone: tz(), entries: out }, null, 2));
      return;
    }
    const lines = [`# Journal export`, ``, `Exported ${nowIso()} · timezone ${tz()} · ${entries.length} entries`, ``];
    let day = '';
    for (const e of entries) {
      const d = localDate(String(e.occurred_at), tz());
      if (d !== day) { lines.push(`## ${d}`, ''); day = d; }
      lines.push(`### ${e.title}`, `*${e.kind} · ${e.author_kind === 'human' ? 'written by the DIRECTOR' : e.author_kind === 'ai' ? 'AI-written' : 'computed by Mission Control'} · ${e.occurred_at} · rev ${e.rev}*`, '', String(e.body), '');
    }
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="project-journal-${localDate(nowIso(), tz())}.md"` });
    res.end(lines.join('\n'));
  });

  r.get('/api/report/morning', ({ query }) => morningReport(s, query.get('hours') ? Number(query.get('hours')) : 24));

  // ============================================================ ROADMAP
  r.get('/api/roadmap', () => {
    const ms = milestoneProgress(db);
    const series = db.all<{ section: string; type: string; day: string; n: number }>("SELECT json_extract(payload_json, '$.section') AS section, type, substr(occurred_at, 1, 10) AS day, COUNT(*) AS n FROM events WHERE type IN ('backlog.ticked','backlog.added','backlog.removed','backlog.unticked') GROUP BY section, type, day ORDER BY day");
    const blockers = orderedItems(db).filter((i) => !i.checked && (i.cd_open || blockedReason(i.text))).map((i) => ({ key: i.key, section: i.section_key, title: i.title, why: i.cd_open ? 'open [DIRECTOR] decision' : blockedReason(i.text) }));
    return {
      milestones: ms, series, blockers, order: 'M1 → M1c → M2 → M3 → M4 → M5, then P0 → P3 (BACKLOG.md order; its intro says milestones follow the bible §F.3 build order)',
      formula: 'Percent = ticked items / total items in that section of BACKLOG.md. Never file counts, lines of code, hours or commits.',
      limitations: ['Items differ in size.', 'Scope history starts at the first committed BACKLOG.md; earlier plans live in docs/archive.', 'Unticked items that say PROVEN are shown in Review, not Done.'],
    };
  });

  // ============================================================ DOCS / KNOWLEDGE
  r.get('/api/docs', () => {
    const docs = db.all<{ path: string; taken_at: string; sha256: string; n: number }>('SELECT path, MAX(taken_at) AS taken_at, sha256, COUNT(*) AS n FROM doc_snapshots GROUP BY path ORDER BY path');
    return { docs: docs.map((d) => ({ ...d, snapshots: d.n, archive: d.path.startsWith(s.config.project.archiveDir), authority: s.config.project.authorityDocs.includes(d.path), lastCommit: db.get("SELECT c.hash, c.author_name, c.committed_at, c.subject FROM commit_files f JOIN commits c ON c.hash = f.hash WHERE f.path = ? ORDER BY c.committed_at DESC LIMIT 1", d.path) })) };
  });
  r.get('/api/docs/content', ({ query }) => {
    const path = query.get('path') || '';
    const snap = db.get<{ content: string; taken_at: string; sha256: string }>('SELECT content, taken_at, sha256 FROM doc_snapshots WHERE path = ? ORDER BY taken_at DESC LIMIT 1', path);
    if (!snap) throw new HttpError(404, 'not_found', 'Document not indexed');
    const isCodex = path === 'VIBE_CODEX.md';
    const secs = sections(snap.content, isCodex ? 2 : 3);
    const section = query.get('section');
    let text = snap.content;
    if (isCodex && !section) text = '*VIBE_CODEX.md is ~3,000 lines. Pick a section on the left - it is never rendered (or sent to AI) whole.*';
    if (section) { const sec = secs.find((x) => `${x.anchor}-${x.ord}` === section || x.anchor === section); if (sec) text = `${'#'.repeat(sec.level)} ${sec.heading}\n${sec.body}`; }
    return {
      path, takenAt: snap.taken_at, sha256: snap.sha256, archive: path.startsWith(s.config.project.archiveDir), html: md.render(text), sections: secs.map((x) => ({ ord: x.ord, level: x.level, heading: x.heading, anchor: `${x.anchor}-${x.ord}`, tags: x.tags, lines: [x.lineStart, x.lineEnd] })),
      history: db.all('SELECT c.hash, c.author_name, c.committed_at, c.subject, f.additions, f.deletions FROM commit_files f JOIN commits c ON c.hash = f.hash WHERE f.path = ? ORDER BY c.committed_at DESC LIMIT 50', path),
      snapshots: db.all('SELECT sha256, taken_at FROM doc_snapshots WHERE path = ? ORDER BY taken_at DESC LIMIT 50', path),
    };
  });
  r.get('/api/docs/registers', () => {
    const bible = db.get<{ content: string }>("SELECT content FROM doc_snapshots WHERE path = '00_BIBLE.md' ORDER BY taken_at DESC LIMIT 1")?.content ?? '';
    const refs = db.get<{ content: string }>("SELECT content FROM doc_snapshots WHERE path = '00_REFERENCES.md' ORDER BY taken_at DESC LIMIT 1")?.content ?? '';
    const bs = sections(bible);
    const table = (needle: string) => { const sec = bs.find((x) => x.heading.includes(needle)); return sec ? { heading: sec.heading, line: sec.lineStart, rows: tableRows(sec.body) } : null; };
    const tagCounts: Record<string, number> = {};
    for (const x of bs) for (const t of x.tags) tagCounts[t] = (tagCounts[t] ?? 0) + 1;
    return {
      placeholders: table('PLACEHOLDER REGISTER'), contradictions: table('CONTRADICTION REGISTER'), bibleSections: bs.map((x) => ({ heading: x.heading, level: x.level, tags: x.tags, line: x.lineStart })), bibleTagCounts: tagCounts,
      references: sections(refs).filter((x) => x.level <= 3).map((x) => ({ heading: x.heading, level: x.level, tags: x.tags, line: x.lineStart })),
      placeholderUses: [...new Set((bible.match(/\[PLACEHOLDER: [^\]]+\]/g) || []))],
    };
  });
}

function inferOwner(text: string, matches: Array<{ claim: { holder: string | null } }>): string | null {
  if (matches.length) return matches[0].claim.holder;
  if (/\[DIRECTOR\]/.test(text) && !/ANSWERED/.test(text)) return 'DIRECTOR';
  return null;
}

function journalOut(e: Record<string, unknown>) {
  return { ...e, tags: pj(e.tags_json, []), refs: pj(e.refs_json, []), tags_json: undefined, refs_json: undefined };
}

export function dailySummary(s: Services, date: string) {
  const { db } = s.ctx;
  const tz = resolveTz(s.config.timezone);
  const r = dayRange(date, tz);
  const q = (types: string) => db.all<EventRow>(`SELECT * FROM events WHERE occurred_at >= ? AND occurred_at < ? AND (${types}) ORDER BY occurred_at`, r.from, r.to).map(toApiEvent);
  const commits = q("type = 'git.commit'");
  const ticks = q("type = 'backlog.ticked'");
  const nightlies = q("type IN ('nightly.green','nightly.red')");
  const harness = q("type LIKE 'harness.%'");
  const setbacks = q("type IN ('nightly.red','claude.tool_error') OR severity = 'critical'");
  const memory = q("type = 'memory.changed'");
  const decisionsAnswered = q("type = 'decision.answered'");
  const sessions = db.all('SELECT id, title, started_at, last_at, tool_calls, tool_errors, last_text FROM sessions WHERE relevant = 1 AND last_at >= ? AND started_at < ? ORDER BY started_at', r.from, r.to);
  const journal = db.all<Record<string, unknown>>('SELECT * FROM journal WHERE deleted_at IS NULL AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at', r.from, r.to).map(journalOut);
  const counts = db.all<{ source_id: string; n: number }>('SELECT source_id, COUNT(*) AS n FROM events WHERE occurred_at >= ? AND occurred_at < ? GROUP BY source_id', r.from, r.to);
  return {
    date, tz, range: r, author: 'computed by Mission Control from events (not AI-written)', commits, ticks, nightlies, harness, setbacks: setbacks.slice(0, 50), memory, decisionsAnswered, sessions, journal, counts,
    // the watched-app source reads 'disconnected' until a profile names something to watch: expected, not a gap in the record
    gaps: s.ctx.sources.list().filter((x) => !['connected', 'disabled'].includes(x.state) && x.id !== 'app-processes').map((x) => `${x.label}: ${x.state}`),
  };
}

export function morningReport(s: Services, hours: number) {
  const { db } = s.ctx;
  const from = new Date(Date.now() - hours * 3600_000).toISOString();
  const nightly = latestNightly(db);
  const commits = db.all<Record<string, unknown>>('SELECT hash, subject, proof_line, committed_at, author_name FROM commits WHERE committed_at > ? ORDER BY committed_at', from);
  const ticks = db.all<EventRow>("SELECT * FROM events WHERE type = 'backlog.ticked' AND occurred_at > ? ORDER BY occurred_at", from).map(toApiEvent);
  const failures = db.all<EventRow>("SELECT * FROM events WHERE occurred_at > ? AND (type IN ('nightly.red') OR (type LIKE 'harness.%' AND status = 'failed')) ORDER BY occurred_at", from).map(toApiEvent);
  const open = decisions(db, 'open');
  const ns = nextSteps(db, s.locks.snapshot().items);
  return {
    generatedAt: nowIso(), window: { from, to: nowIso(), hours }, author: 'Generated by Mission Control from evidence. Not AI-written.',
    green: nightly ? { stamp: nightly.stamp, verdict: nightly.verdict, passed: nightly.passed, failed: nightly.failed, commit: nightly.commit_ref, checks: pj(nightly.checks_json, null) } : null,
    done: [...commits.map((c) => ({ kind: 'commit', title: c.subject, proof: c.proof_line, ref: c.hash, at: c.committed_at })), ...ticks.map((t) => ({ kind: 'tick', title: t.title, proof: (t.payload as unknown as { proof?: string } | null)?.proof ?? null, ref: t.id, at: t.occurredAt }))],
    notDone: failures, decisions: open.map((d, i) => ({ n: i + 1, ...d })), next: ns, tree: s.git.summaryTree(), locks: s.locks.snapshot().items,
  };
}

export { redactText, join };
