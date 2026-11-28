import { z } from 'zod';
import { existsSync, statSync, createReadStream, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, extname } from 'node:path';
import type { Router } from './router.ts';
import { parse, HttpError } from './router.ts';
import type { Services } from '../main.ts';
import { toApiEvent, linksFor, type EventRow } from '../core/events.ts';
import { isInside } from '../core/paths.ts';
import { nowIso, j, pj } from '../db/db.ts';
import { log } from '../core/log.ts';
import { PlanRequest } from '../actions/actions.ts';
import { readCost } from '../sources/cost.ts';
import { readLanes } from '../sources/lanes.ts';

const IMG_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.log': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8' };

export function registerOps(r: Router, s: Services): void {
  const { db } = s.ctx;

  // ============================================================ COST
  r.get('/api/cost', () => readCost(s.config.project.root));
  r.get('/api/lanes', () => ({ lanes: readLanes(s.config.project.root) }));

  // ============================================================ VERIFICATION
  // What the project's verification command (Tools/otto_verify.sh) and its harnesses reported. Values are exactly what
  // each RESULTS.md / RESULT.md says; nothing is recomputed here.
  r.get('/api/verification/nightlies', () => {
    const runs = db.all<Record<string, unknown>>("SELECT * FROM harness_runs WHERE kind = 'nightly' ORDER BY stamp");
    return {
      runs: runs.map((x) => ({ ...x, checks: pj(x.checks_json, null), checks_json: undefined, selftests: db.all('SELECT test, checks, verdict, line FROM selftest_counts WHERE run_id = ?', String(x.id)) })),
      note: 'harness-reported: values are exactly what each RESULTS.md says.',
    };
  });
  r.get('/api/verification/selftests', () => ({
    series: db.all("SELECT s.test, s.checks, s.verdict, h.stamp, h.occurred_at FROM selftest_counts s JOIN harness_runs h ON h.id = s.run_id ORDER BY h.stamp"),
  }));
  r.get('/api/verification/harness', () => ({ runs: db.all<Record<string, unknown>>("SELECT * FROM harness_runs WHERE kind <> 'nightly' ORDER BY occurred_at DESC").map((x) => ({ ...x, checks: pj(x.checks_json, null), checks_json: undefined })) }));

  // ============================================================ AGENTS
  r.get('/api/agents', () => {
    const locks = s.locks.snapshot();
    const live = s.claude.live;
    const app = s.app.state;
    const codeExt = /\.(c|cc|cpp|h|hpp|cs|go|java|js|jsx|kt|py|rb|rs|swift|ts|tsx|ps1|sh|ini|toml|yml|yaml|md|json)$/i;
    const claims = locks.items.filter((l) => l.kind === 'claim');
    const assetClaims = claims.filter((c) => c.path && /\.(png|jpe?g|gif|webp|psd|fig|sketch|blend|fbx|glb|wav|mp3|ogg|mp4|mov|ttf|otf|db|sqlite|bin|zip|pdf)$/i.test(c.path));
    const codeClaims = claims.filter((c) => c.path && codeExt.test(c.path));
    const buildLock = locks.items.find((l) => l.kind === 'lock' && (l.name === 'build' || l.name === 'editor'));
    const assetHolders = new Set(assetClaims.map((c) => c.holder).filter(Boolean));
    const buildActive = app.building > 0 || !!buildLock;
    return {
      sessions: db.all('SELECT id, slug, cwd, title, started_at, last_at, entrypoint, version, model, user_turns, assistant_msgs, tool_calls, tool_errors, sidechain_msgs, input_tokens, output_tokens, cache_read_tokens, cache_create_tokens, relevant, relevance, first_prompt, last_text, commands, bytes FROM sessions ORDER BY last_at DESC LIMIT 200'),
      live, locks, scheduled: s.claude.scheduled, hooksInstalled: s.actions.hooksInstalled(), sessionMode: s.config.claude.sessionMode,
      lanes: [
        { lane: 'READ', limit: 'unlimited', active: live.filter((l) => l.alive).length, holders: live.filter((l) => l.alive).map((l) => `${l.name} (pid ${l.pid})`), violation: null, basis: 'live Claude Code processes (~/.claude/sessions + tasklist)' },
        { lane: 'CODE', limit: 'many (one worktree each)', active: codeClaims.length, holders: codeClaims.map((c) => `${c.path} · ${c.holder}`), worktrees: s.git.worktrees, violation: null, basis: 'otto_lock.sh checkouts on code paths + git worktrees' },
        { lane: 'ASSET', limit: 'exactly 1', active: assetHolders.size, holders: assetClaims.map((c) => `${c.path} · ${c.holder}`), violation: assetHolders.size > 1 ? `${assetHolders.size} different writers of unmergeable files: ${[...assetHolders].join(', ')}` : null, basis: 'checkouts on binary / designer-authored files (they cannot be merged)' },
        { lane: 'BUILD', limit: 'exactly 1', active: (app.building > 0 ? 1 : 0) + (buildLock ? 1 : 0), holders: [...(app.building ? [`build processes ×${app.building}`] : []), ...(buildLock ? [`build lock: ${buildLock.holder} (${buildLock.why ?? ''})`] : [])], violation: buildActive && app.running ? `A build is running while ${app.label} is running - it may refuse the build` : null, basis: 'build processes from the profile + the build lock (00_RULES: take the build lock before ANY build or verification run)' },
      ],
    };
  });
  r.get('/api/agents/sessions/:id', ({ params, query }) => {
    const sess = db.get('SELECT * FROM sessions WHERE id = ?', params.id);
    if (!sess) throw new HttpError(404, 'not_found', 'No such session');
    const limit = Math.min(2000, Number(query.get('limit') || 400));
    const events = db.all<EventRow>("SELECT e.* FROM events e JOIN links l ON l.from_kind = 'event' AND l.from_id = e.id WHERE l.to_kind = 'session' AND l.to_id = ? ORDER BY e.occurred_at DESC LIMIT ?", params.id, limit).map(toApiEvent);
    const hooks = db.all<EventRow>("SELECT * FROM events WHERE source_id = 'claude-hooks' AND json_extract(payload_json, '$.sessionId') = ? ORDER BY occurred_at DESC LIMIT 200", params.id).map(toApiEvent);
    return { session: { ...sess, files: pj((sess as Record<string, unknown>).files_touched_json, []) }, events, hooks, live: s.claude.live.find((l) => l.sessionId === params.id) ?? null, note: 'Only telemetry that exists in the transcript is shown. No hidden reasoning. "Last observed" is the last transcript write.' };
  });
  r.get('/api/agents/memory', () => ({ files: db.all('SELECT m.*, (SELECT COUNT(*) FROM memory_revisions r WHERE r.path = m.path) AS revisions FROM memory_files m ORDER BY last_changed DESC'), note: 'Revision history begins when Mission Control first saw each file.' }));
  r.get('/api/agents/memory/revisions', ({ query }) => ({ revisions: db.all('SELECT id, sha256, at, content, change FROM memory_revisions WHERE path = ? ORDER BY id DESC LIMIT 50', query.get('path') || '') }));

  // ============================================================ ARTIFACTS
  r.get('/api/artifacts', ({ query }) => {
    const where = ['present = 1'];
    const p: Array<string | number> = [];
    if (query.get('kind')) { where.push(`kind IN (${query.get('kind')!.split(',').map(() => '?').join(',')})`); p.push(...query.get('kind')!.split(',')); }
    if (query.get('folder')) { where.push('(folder = ? OR folder LIKE ?)'); p.push(query.get('folder')!, `${query.get('folder')}/%`); }
    if (query.get('suspect') === '1') where.push('suspect = 1');
    if (query.get('q')) { where.push('(path LIKE ? OR caption LIKE ?)'); p.push(`%${query.get('q')}%`, `%${query.get('q')}%`); }
    const limit = Math.min(500, Number(query.get('limit') || 120));
    const offset = Number(query.get('offset') || 0);
    const total = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM artifacts WHERE ${where.join(' AND ')}`, ...p)!.n;
    return {
      total, artifacts: db.all(`SELECT id, path, root, folder, kind, ext, size, mtime_ms, sha256, hash_note, width, height, suspect, suspect_reason, captured_at, task, caption, tags_json FROM artifacts WHERE ${where.join(' AND ')} ORDER BY mtime_ms DESC LIMIT ? OFFSET ?`, ...p, limit, offset),
      folders: db.all("SELECT task, COUNT(*) AS n, SUM(suspect) AS suspect, MAX(mtime_ms) AS last FROM artifacts WHERE present = 1 GROUP BY task ORDER BY last DESC"), kinds: db.all('SELECT kind, COUNT(*) AS n FROM artifacts WHERE present = 1 GROUP BY kind'),
      source: s.ctx.sources.get('evidence'),
    };
  });
  r.get('/api/artifacts/:id', ({ params }) => {
    const a = db.get<Record<string, unknown>>('SELECT * FROM artifacts WHERE id = ?', params.id);
    if (!a) throw new HttpError(404, 'not_found', 'No such artifact');
    const folderTop = String(a.folder).split('/')[0];
    const events = db.all<EventRow>("SELECT * FROM events WHERE json_extract(source_ref_json, '$.file') = ? OR json_extract(source_ref_json, '$.folder') LIKE ? ORDER BY occurred_at DESC LIMIT 20", String(a.path), `%${folderTop}%`).map(toApiEvent);
    const commits = db.all("SELECT c.hash, c.subject, c.committed_at, l.method, l.detail FROM links l JOIN commits c ON c.hash = l.from_id WHERE l.to_kind = 'evidence_folder' AND l.to_id = ?", folderTop);
    const nightly = /^nightly\/([^/]+)/.exec(String(a.folder))?.[1];
    const nightlyRun = nightly ? db.get('SELECT id, stamp, verdict, commit_ref FROM harness_runs WHERE id = ?', `nightly:${nightly}`) : null;
    return { artifact: { ...a, tags: pj(a.tags_json, []) }, events, commits, nightly: nightlyRun, available: existsSync(String(a.path)) && s.evidence.mounted().ok, links: linksFor(db, 'artifact', params.id) };
  });
  r.patch('/api/artifacts/:id', ({ params, body }) => {
    const b = parse(z.object({ caption: z.string().max(2000).optional(), tags: z.array(z.string().max(40)).max(30).optional() }), body);
    if (!db.get('SELECT id FROM artifacts WHERE id = ?', params.id)) throw new HttpError(404, 'not_found', 'No such artifact');
    if (b.caption !== undefined) db.run('UPDATE artifacts SET caption = ? WHERE id = ?', b.caption, params.id);
    if (b.tags) db.run('UPDATE artifacts SET tags_json = ? WHERE id = ?', j(b.tags), params.id);
    return { ok: true, note: 'Caption and tags are app-only; the original file is untouched.' };
  });
  const artifactPath = (id: string): string => {
    const a = db.get<{ path: string; root: string }>('SELECT path, root FROM artifacts WHERE id = ?', id);
    if (!a) throw new HttpError(404, 'not_found', 'No such artifact');
    const roots = [s.config.evidence.root, join(s.config.project.root, 'Saved')];
    if (!roots.some((r2) => isInside(a.path, r2)) || s.config.project.frozenArchives.some((f) => isInside(a.path, f))) throw new HttpError(403, 'denied', 'Artifact is outside the evidence roots');
    if (!s.evidence.mounted().ok && isInside(a.path, s.config.evidence.root)) throw new HttpError(503, 'unmounted', 'The evidence drive is unmounted; the record is kept but the file cannot be read now.');
    if (!existsSync(a.path)) throw new HttpError(404, 'gone', 'File no longer exists at its recorded path');
    return a.path;
  };
  r.get('/api/artifacts/:id/file', ({ params, res }) => {
    const p = artifactPath(params.id);
    const ext = extname(p).toLowerCase();
    const type = IMG_TYPES[ext];
    if (!type) throw new HttpError(415, 'type', 'This artifact type is not previewable (download it from its folder).');
    const st = statSync(p);
    if (type.startsWith('text/') && st.size > 5 * 1024 * 1024) throw new HttpError(413, 'too_large', 'Text artifact larger than 5 MB - open it from disk');
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'private, max-age=300', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' });
    createReadStream(p).pipe(res);
  });
  r.get('/api/artifacts/:id/thumb', async ({ params, res }) => {
    const p = artifactPath(params.id);
    const st = statSync(p);
    const dir = join(s.ctx.dataDir, 'thumbs');
    mkdirSync(dir, { recursive: true });
    const out = join(dir, `${params.id}-${Math.round(st.mtimeMs)}.webp`);
    if (!existsSync(out)) {
      try {
        const sharp = (await import('sharp')).default;
        await sharp(p, { limitInputPixels: 20000 * 20000 }).resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toFile(out);
        db.run('UPDATE artifacts SET thumb = ? WHERE id = ?', out, params.id);
        pruneThumbs(dir, s.config.retention.thumbnailsMaxMb);
      } catch (e) {
        log.warn(`thumb ${p}: ${(e as Error).message}`);
        throw new HttpError(422, 'thumb', `Could not make a thumbnail: ${(e as Error).message}`);
      }
    }
    res.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=86400' });
    createReadStream(out).pipe(res);
  });

  // ============================================================ ACTIONS (gated)
  r.post('/api/actions/plan', async ({ body }) => {
    const parsed = PlanRequest.safeParse(body);
    if (!parsed.success) throw new HttpError(400, 'validation_failed', 'Not an allow-listed action', parsed.error.issues);
    try { return await s.actions.plan(parsed.data); } catch (e) { throw new HttpError(400, 'plan_failed', (e as Error).message); }
  });
  r.post('/api/actions/:id/approve', async ({ params, body }) => {
    const b = parse(z.object({ confirm: z.string().max(10) }), body);
    try { return await s.actions.approve(params.id, b.confirm); } catch (e) { throw new HttpError(400, 'approve_failed', (e as Error).message); }
  });
  r.post('/api/actions/audit/:id/cancel', async ({ params }) => ({ result: await s.actions.cancel(Number(params.id)) }));
  r.get('/api/actions/audit', () => ({ audit: s.actions.audit(), note: 'The audit log is separate from activity telemetry and records every approved action, its exact command, output and resulting commit.' }));
  r.get('/api/actions/audit/:id', ({ params }) => {
    const a = s.actions.auditDetail(Number(params.id));
    if (!a) throw new HttpError(404, 'not_found', 'No such audit entry');
    return { audit: { ...(a as Record<string, unknown>), detail: pj((a as Record<string, unknown>).detail_json, null) } };
  });

  // ============================================================ ASSISTANT
  r.post('/api/assistant/preview', ({ body }) => {
    const b = parse(z.object({ question: z.string().min(2).max(2000) }), body);
    return s.assistant.preview(b.question);
  });
  r.post('/api/assistant/ask', async ({ body }) => {
    const b = parse(z.object({ question: z.string().min(2).max(2000), previewed: z.boolean().default(false) }), body);
    try { return await s.assistant.ask(b.question, { previewed: b.previewed }); } catch (e) { throw new HttpError(400, 'assistant', (e as Error).message); }
  });
  r.post('/api/assistant/feedback', ({ body }) => {
    const b = parse(z.object({ key: z.string().min(1).max(300), verdict: z.enum(['dismissed', 'corrected', 'useful']), note: z.string().max(1000).nullable().optional() }), body);
    s.assistant.feedback(b.key, b.verdict, b.note ?? null);
    return { ok: true, note: 'Remembered. Future answers include your feedback as context.' };
  });
  r.get('/api/assistant/history', () => ({ history: s.assistant.history(), budget: s.assistant.budget(), provider: s.config.ai.provider }));

  // ============================================================ HOOKS (secret-authenticated, see main.ts)
  r.post('/api/hooks/claude', ({ req, body }) => {
    if (!s.actions.hookSecretMatches(String(req.headers['x-project-hook'] || ''))) throw new HttpError(403, 'hook', 'bad hook secret');
    return s.actions.ingestHook(body);
  });

  // ============================================================ SPOKEN BRIEFING (local speech, no provider)
  r.get('/api/briefing', ({ query }) => s.briefing.script(query.get('persona') === 'hype' ? 'hype' : 'luther'));
  r.get('/api/briefing/voices', async () => s.briefing.voices());
  r.post('/api/briefing/render', async ({ body }) => {
    const b = parse(z.object({ style: z.enum(['jarvis', 'translator']).default('jarvis'), persona: z.enum(['luther', 'hype']).default('luther'), voice: z.string().min(1).max(100), translatorVoice: z.string().min(1).max(100).optional(), rate: z.number().min(-5).max(5).default(0) }), body);
    const script = s.briefing.script(b.persona);
    const utts = s.briefing.utterances(script, b.style);
    try { return { script, style: b.style, audio: await s.briefing.render(utts, { calm: b.voice, translator: b.translatorVoice ?? b.voice }, b.rate) }; } catch (e) { throw new HttpError(400, 'tts', (e as Error).message); }
  });
  r.get('/api/briefing/audio/:key', ({ params, res }) => {
    const p = s.briefing.audioPath(params.key);
    if (!p) throw new HttpError(404, 'not_found', 'No such audio');
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': statSync(p).size, 'Cache-Control': 'private, max-age=3600' });
    createReadStream(p).pipe(res);
  });

  r.get('/api/now', () => ({ now: nowIso() }));
}

function pruneThumbs(dir: string, maxMb: number): void {
  const files = readdirSync(dir).map((f) => { const p = join(dir, f); const st = statSync(p); return { p, size: st.size, at: st.atimeMs }; }).sort((a, b) => a.at - b.at);
  let total = files.reduce((a, f) => a + f.size, 0);
  for (const f of files) { if (total <= maxMb * 1048576) break; rmSync(f.p); total -= f.size; }
}
