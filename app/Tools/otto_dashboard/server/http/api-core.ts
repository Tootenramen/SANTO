import { z } from 'zod';
import { existsSync, readFileSync, statSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Router } from './router.ts';
import { parse, HttpError, CSRF_TOKEN } from './router.ts';
import type { Services } from '../main.ts';
import { toApiEvent, linksFor, type EventRow } from '../core/events.ts';
import { searchAll } from './search.ts';
import { safeResolve, PathDenied, isInside } from '../core/paths.ts';
import { isSecretFile, redactDeep, redactText } from '../core/redact.ts';
import { saveConfig, ConfigSchema, DATA_DIR, type Config } from '../config.ts';
import { decisions, latestNightly, lastGreenNightly, nextSteps, milestoneProgress, currentMilestone, resolveTz, localDate } from '../core/insights.ts';
import { nowIso, pj } from '../db/db.ts';
import { sseClients } from './sse.ts';
import { resetDemo } from '../demo/demo.ts';
import { run } from '../core/proc.ts';
import { buildOperation, summariseOperation, TranscriptReader, type CommitRow, type OperationView } from '../sources/operation.ts';

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'));

export function registerCore(r: Router, s: Services): void {
  const { db } = s.ctx;

  r.get('/api/otto', () => s.otto.snapshot());

  // What Tools/otto_mc.ps1's MACHINE block also reads: the newest commit, the dirty files, the PROJECT locks. Read-only,
  // held for a few seconds so a screen redrawing every second does not run git every second.
  let heldConsole: { at: number; value: { at: string; head: string | null; dirty: string[]; dirtyCount: number; locks: unknown[] } } | null = null;
  r.get('/api/otto/console', async () => {
    if (heldConsole && Date.now() - heldConsole.at < 4000) return heldConsole.value;
    const root = s.config.project.root;
    const [h, d] = await Promise.all([
      run('git', ['-C', root, 'log', '--oneline', '-1'], { timeoutMs: 5000 }),
      run('git', ['-C', root, 'status', '--short'], { timeoutMs: 8000 }),
    ]);
    const dirty = d.stdout.split(/\r?\n/).filter(Boolean);
    const value = { at: new Date().toISOString(), head: h.code === 0 ? h.stdout.trim() || null : null, dirty: dirty.slice(0, 12), dirtyCount: dirty.length, locks: s.locks.snapshot().items };
    heldConsole = { at: Date.now(), value };
    return value;
  });

  // The operation as a whole: the cast, the switch, trouble, what waits on the DIRECTOR, the proof (sources/operation.ts).
  // Built from files on request. Read-only, and held for a moment so the home page and the full view share one build.
  const transcripts = new TranscriptReader();
  let held: { at: number; view: OperationView } | null = null;
  const operation = (): OperationView => {
    if (held && Date.now() - held.at < 1500) return held.view;
    const view = buildOperation({
      root: s.config.project.root, claudeHome: s.config.claude.home, otto: s.otto.snapshot(), locks: s.locks.snapshot().items,
      commits: db.all<CommitRow>('SELECT hash, committed_at, subject FROM commits ORDER BY committed_at DESC LIMIT 80'),
      live: s.claude.live, reader: transcripts,
      relevant: (id) => !!db.get<{ relevant: number }>('SELECT relevant FROM sessions WHERE id = ?', id)?.relevant,
    });
    held = { at: Date.now(), view };
    return view;
  };
  r.get('/api/operation', () => operation());
  r.get('/api/operation/summary', () => summariseOperation(operation()));

  r.get('/api/bootstrap', () => ({
    csrf: CSRF_TOKEN, version: pkg.version, demo: s.config.demo, projectName: s.config.project.name, startedAt: s.ctx.startedAt,
    timezone: resolveTz(s.config.timezone), timezoneSetting: s.config.timezone, theme: s.config.theme, density: s.config.density, skin: s.config.skin,
    aiProvider: s.config.ai.provider, notificationsEnabled: s.config.notifications.enabled, paused: s.paused, configErrors: s.configErrors,
    setupCompleted: !!db.get<{ value: string }>("SELECT value FROM ui_state WHERE key = 'setup.completed'")?.value,
    dataDir: s.ctx.dataDir, configPath: s.configPath, projectRoot: s.config.project.root, evidenceRoot: s.config.evidence.root,
  }));

  // ------------------------------------------------------------ overview
  r.get('/api/overview', ({ query }) => {
    const since = query.get('since') || (db.get<{ value: string }>("SELECT value FROM ui_state WHERE key = 'lastVisit'")?.value ?? new Date(Date.now() - 24 * 3600_000).toISOString());
    const sinceCounts = db.all<{ type: string; n: number }>('SELECT type, COUNT(*) AS n FROM events WHERE ingested_at > ? OR occurred_at > ? GROUP BY type ORDER BY n DESC', since, since);
    const highlights = db.all<EventRow>(`SELECT * FROM events WHERE occurred_at > ? AND type IN ('git.commit','backlog.ticked','nightly.green','nightly.red','decision.raised','memory.changed','harness.soak','harness.verify','evidence.folder','action.succeeded','lock.stale','system.disk_low')
      ORDER BY occurred_at DESC LIMIT 30`, since).map(toApiEvent);
    const locks = s.locks.snapshot();
    const tree = s.git.tree;
    const nightly = latestNightly(db);
    const lastGreen = lastGreenNightly(db);
    const open = decisions(db, 'open');
    const attention: Array<{ kind: string; severity: string; title: string; detail: string; link: string; basis: string }> = [];
    for (const d of open) attention.push({ kind: 'decision', severity: 'notice', title: d.question, detail: d.recommendation ? `Recommendation: ${d.recommendation}` : d.origin === 'backlog_cd' ? 'Open [DIRECTOR] item in BACKLOG.md' : 'No recommendation stated', link: `#/decisions?id=${encodeURIComponent(d.id)}`, basis: d.origin === 'backlog_cd' ? `BACKLOG.md line ${d.ref?.line}` : `REPORT.md ${d.ref?.stamp} #${d.ref?.number}` });
    if (nightly?.verdict === 'RED') attention.push({ kind: 'nightly', severity: 'error', title: `Latest nightly is RED (${nightly.stamp})`, detail: `${nightly.failed} failed, ${nightly.passed} passed`, link: `#/verification?nightly=${nightly.id}`, basis: 'RESULTS.md' });
    if (tree && tree.entries.length) attention.push({ kind: 'tree', severity: 'warning', title: `Working tree dirty: ${tree.entries.length} change(s) on ${tree.branch}`, detail: tree.entries.slice(0, 5).map((e) => `${e.xy} ${e.path}${e.lfs ? ' (LFS)' : ''}`).join(' · '), link: '#/git?tab=tree', basis: '00_RULES rule 5 · git status (no optional locks)' });
    for (const l of locks.items.filter((x) => x.stale)) attention.push({ kind: 'lock', severity: 'warning', title: `Stale ${l.kind === 'lock' ? `${l.name} lock` : `checkout ${l.path}`} (${l.ageMin} min)`, detail: `held by ${l.holder}: ${l.why ?? ''}`, link: '#/agents', basis: `.otto_locks epoch; stale after ${locks.staleMinutes} min` });
    for (const d of s.system.drives) {
      if (d.belowStopLine) attention.push({ kind: 'disk', severity: 'critical', title: `${d.drive} has ${d.freeGb} GB free — under the ${s.config.system.diskStopGb} GB stop line`, detail: '00_RULES stop condition', link: '#/settings', basis: 'statfs' });
      if (!d.mounted) attention.push({ kind: 'disk', severity: 'warning', title: `${d.drive} is not mounted`, detail: 'Evidence history stays indexed; new evidence cannot be read.', link: '#/settings?tab=sources', basis: 'drive check' });
    }
    const suspect = db.all<{ folder: string; n: number }>("SELECT folder, COUNT(*) AS n FROM artifacts WHERE suspect = 1 AND present = 1 AND mtime_ms > ? GROUP BY folder", Date.now() - 7 * 86400_000);
    for (const sf of suspect) attention.push({ kind: 'evidence', severity: 'warning', title: `${sf.n} suspect still(s) in ${sf.folder}`, detail: 'Capture dimensions are implausible (e.g. a squeezed editor viewport).', link: `#/artifacts?suspect=1&folder=${encodeURIComponent(sf.folder)}`, basis: 'image header dimensions vs siblings' });
    for (const src of s.ctx.sources.list().filter((x) => ['error', 'permission_denied'].includes(x.state))) attention.push({ kind: 'source', severity: 'warning', title: `Source ${src.label}: ${src.state}`, detail: src.lastError ?? src.detail ?? '', link: '#/settings?tab=sources', basis: 'source health' });
    const unmatched = locks.items.filter((l) => l.kind === 'claim');
    const ns = nextSteps(db, locks.items);
    return {
      since, sinceCounts, highlights,
      active: {
        app: s.app.state,
        sessions: s.claude.live.filter((l) => l.alive).map((l) => ({ ...l, relevant: !!db.get<{ relevant: number }>('SELECT relevant FROM sessions WHERE id = ?', l.sessionId)?.relevant })),
        locks: locks.items, claimsNotOnBacklog: unmatched.filter((c) => !ns.steps.some((st) => st.claims.some((x) => x.startsWith(c.path ?? '\0')))).map((c) => c.path),
      },
      attention: attention.sort((a, b) => sevRank(b.severity) - sevRank(a.severity)),
      next: ns, nightly: nightly ? { ...nightly, checks: pj(nightly.checks_json, null) } : null, lastGreen: lastGreen ? { stamp: lastGreen.stamp, id: lastGreen.id, commit: lastGreen.commit_ref, at: lastGreen.occurred_at } : null,
      milestone: currentMilestone(db), milestones: milestoneProgress(db), sources: s.ctx.sources.list(), tree: tree ? { branch: tree.branch, oid: tree.oid, count: tree.entries.length, at: tree.at } : null,
      drives: s.system.drives,
    };
  });

  // ------------------------------------------------------------ events
  r.get('/api/events', ({ query }) => {
    const where: string[] = [];
    const params: Array<string | number> = [];
    const multi = (k: string, col: string) => { const v = query.getAll(k).flatMap((x) => x.split(',')).filter(Boolean); if (v.length) { where.push(`${col} IN (${v.map(() => '?').join(',')})`); params.push(...v); } };
    multi('source', 'source_id'); multi('severity', 'severity'); multi('actor', 'actor'); multi('workstream', 'workstream'); multi('provenance', 'provenance');
    const types = query.getAll('type').flatMap((x) => x.split(',')).filter(Boolean);
    if (types.length) { where.push(`(${types.map(() => '(type = ? OR type LIKE ?)').join(' OR ')})`); for (const t of types) params.push(t, `${t}.%`); }
    const exclude = query.getAll('excludeType').flatMap((x) => x.split(',')).filter(Boolean);
    for (const t of exclude) { where.push('type NOT LIKE ?'); params.push(`${t}%`); }
    if (query.get('from')) { where.push('occurred_at >= ?'); params.push(query.get('from')!); }
    if (query.get('to')) { where.push('occurred_at < ?'); params.push(query.get('to')!); }
    if (query.get('minSeverity')) { const m = sevRank(query.get('minSeverity')!); where.push(`CASE severity WHEN 'critical' THEN 5 WHEN 'error' THEN 4 WHEN 'warning' THEN 3 WHEN 'notice' THEN 2 WHEN 'info' THEN 1 ELSE 0 END >= ?`); params.push(m); }
    const before = query.get('before');
    // row-value comparison lets SQLite walk ix_events_time_id instead of scanning
    if (before) { const [t, id] = before.split('|'); where.push('(occurred_at, id) < (?, ?)'); params.push(t, id ?? ''); }
    const after = query.get('afterIngested');
    if (after) { where.push('ingested_at > ?'); params.push(after); }
    const q = query.get('q');
    if (q) { where.push("id IN (SELECT ref FROM search_fts WHERE kind = 'event' AND search_fts MATCH ?)"); params.push(q.split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '')}"*`).join(' AND ')); }
    const limit = Math.min(500, Number(query.get('limit') || 100));
    const rows = db.all<EventRow>(`SELECT * FROM events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY occurred_at DESC, id DESC LIMIT ?`, ...params, limit);
    const last = rows[rows.length - 1];
    return { events: rows.map(toApiEvent), next: rows.length === limit && last ? `${last.occurred_at}|${last.id}` : null };
  });

  r.get('/api/events/facets', () => ({
    sources: db.all('SELECT source_id AS value, COUNT(*) AS n FROM events GROUP BY source_id ORDER BY n DESC'),
    types: db.all("SELECT substr(type, 1, instr(type || '.', '.') - 1) AS value, COUNT(*) AS n FROM events GROUP BY value ORDER BY n DESC"),
    actors: db.all('SELECT actor AS value, COUNT(*) AS n FROM events WHERE actor IS NOT NULL GROUP BY actor ORDER BY n DESC LIMIT 40'),
    workstreams: db.all('SELECT workstream AS value, COUNT(*) AS n FROM events WHERE workstream IS NOT NULL GROUP BY workstream ORDER BY n DESC LIMIT 60'),
    total: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')!.n,
  }));

  r.get('/api/events/:id', ({ params }) => {
    const row = db.get<EventRow>('SELECT * FROM events WHERE id = ?', params.id);
    if (!row) throw new HttpError(404, 'not_found', 'No such event');
    const ev = toApiEvent(row);
    const links = linksFor(db, 'event', row.id);
    const commit = (ev.ref as { commit?: string } | null)?.commit;
    const commitLinks = commit ? linksFor(db, 'commit', commit) : [];
    const ref = ev.ref as { file?: string; line?: number } | null;
    return { event: ev, links: [...links, ...commitLinks], excerptAvailable: !!(ref?.file && canExcerpt(s, ref.file)) };
  });

  r.get('/api/evidence/excerpt', ({ query }) => {
    const file = query.get('file') || '';
    const line = Number(query.get('line') || 1);
    const ctxLines = Math.min(80, Number(query.get('context') || 20));
    if (!canExcerpt(s, file)) throw new HttpError(403, 'denied', 'This file is outside the evidence roots, is a transcript, a frozen archive or a secret file.');
    let abs: string;
    try { abs = safeResolve(excerptRoots(s), file); } catch (e) { throw new HttpError(403, 'denied', (e as PathDenied).message); }
    if (!existsSync(abs)) throw new HttpError(404, 'gone', 'File no longer exists (it may have rotated or been moved). The event keeps what was recorded.');
    const st = statSync(abs);
    if (st.size > 64 * 1024 * 1024) throw new HttpError(413, 'too_large', 'File too large for an excerpt');
    const lines = readFileSync(abs, 'utf8').split(/\r?\n/);
    const from = Math.max(1, line - ctxLines);
    const to = Math.min(lines.length, line + ctxLines);
    return { file: abs, line, from, to, total: lines.length, mtime: new Date(st.mtimeMs).toISOString(), lines: lines.slice(from - 1, to).map((t, i) => ({ n: from + i, text: redactText(t).slice(0, 2000) })) };
  });

  // ------------------------------------------------------------ sources & coverage
  r.get('/api/sources', () => ({ sources: s.ctx.sources.list(), paused: s.paused, stats: { files: s.files.stats, evidence: s.evidence.lastScan, hooksInstalled: s.actions.hooksInstalled() } }));

  r.post('/api/sources/:id/test', async ({ params }) => {
    const id = params.id;
    const t0 = Date.now();
    let ok = false;
    let detail = '';
    switch (id) {
      case 'git': { const x = await s.git.git(['rev-parse', 'HEAD']); ok = x.code === 0; detail = ok ? `HEAD ${x.stdout.trim()}` : x.stderr; break; }
      case 'files': ok = existsSync(s.config.project.root); detail = ok ? `${s.files.stats.watchers} watchers, ${s.files.stats.files} files, last reconcile ${s.files.stats.reconcileMs} ms` : 'root missing'; break;
      case 'docs': ok = existsSync(join(s.config.project.root, 'BACKLOG.md')); detail = ok ? 'BACKLOG.md readable' : 'BACKLOG.md missing'; break;
      case 'evidence': { const m = s.evidence.mounted(); ok = m.ok; detail = m.ok ? `${s.config.evidence.root} readable` : m.detail; break; }
      case 'locks': ok = existsSync(join(s.config.project.root, 'Tools', 'otto_lock.sh')); detail = ok ? 'otto_lock.sh present; .otto_locks readable' : 'otto_lock.sh missing'; break;
      case 'app-processes': ok = s.app.state.configured; detail = ok ? `watching ${s.app.state.watching.join(', ') || 'build processes'}` : 'nothing watched: set watch_processes in Tools/otto_profile.json'; break;
      case 'claude-sessions': case 'claude-memory': ok = existsSync(join(s.config.claude.home, 'projects')); detail = ok ? `${s.config.claude.home} readable` : 'Claude home missing'; break;
      case 'system': ok = s.system.drives.length > 0; detail = s.system.drives.map((d) => `${d.drive} ${d.mounted ? d.freeGb + ' GB free' : 'unmounted'}`).join(', '); break;
      case 'ai': { const p = await s.assistant.providerCheck(); ok = p.ok; detail = p.detail; break; }
      case 'scheduled-tasks': await s.claude.refreshScheduled(); ok = true; detail = `${s.claude.scheduled.length} matching tasks`; break;
      default: throw new HttpError(404, 'unknown_source', `Unknown source ${id}`);
    }
    return { id, ok, detail, ms: Date.now() - t0 };
  });

  r.get('/api/coverage', ({ query }) => {
    const tz = resolveTz(s.config.timezone);
    const days = Math.min(120, Number(query.get('days') || 45));
    const from = new Date(Date.now() - days * 86400_000).toISOString();
    const rows = db.all<{ occurred_at: string; source_id: string }>('SELECT occurred_at, source_id FROM events WHERE occurred_at >= ?', from);
    const grid: Record<string, Record<string, number>> = {};
    for (const r2 of rows) { const d = localDate(r2.occurred_at, tz); (grid[d] ??= {})[r2.source_id] = (grid[d]?.[r2.source_id] ?? 0) + 1; }
    const firstBySource = db.all<{ source_id: string; first: string; last: string }>('SELECT source_id, MIN(occurred_at) AS first, MAX(occurred_at) AS last FROM events GROUP BY source_id');
    const earliest = db.get<{ t: string }>('SELECT MIN(occurred_at) AS t FROM events')?.t ?? null;
    return { tz, days, grid, sources: firstBySource, earliest, note: 'Counts per local day per source. A day with no events from a source between its first and last date is a coverage gap, not proof nothing happened.' };
  });

  // ------------------------------------------------------------ search
  r.get('/api/search', ({ query }) => searchAll(db, query.get('q') || '', { kinds: query.get('kinds')?.split(','), limit: Math.min(200, Number(query.get('limit') || 50)), offset: Number(query.get('offset') || 0) }));

  // ------------------------------------------------------------ settings
  r.get('/api/settings', () => ({ config: s.config, path: s.configPath, dataDir: s.ctx.dataDir, errors: s.configErrors, schemaDefaults: ConfigSchema.parse({}) }));
  r.put('/api/settings', async ({ body }) => {
    const next = saveConfig(body);
    const restartKeys = ['port', 'project', 'claude', 'demo', 'disabledSources'];
    // the unmount simulation is live-applicable; only a changed evidence root/limit needs a restart
    const evidenceKey = (e: Config['evidence']) => JSON.stringify({ ...e, simulateUnmounted: undefined });
    const needsRestart = restartKeys.some((k) => JSON.stringify((next as Record<string, unknown>)[k]) !== JSON.stringify((s.config as Record<string, unknown>)[k])) || evidenceKey(next.evidence) !== evidenceKey(s.config.evidence);
    // live-applicable settings take effect immediately (adapters read the shared config object)
    Object.assign(s.config, { ...next, project: s.config.project, evidence: { ...s.config.evidence, simulateUnmounted: next.evidence.simulateUnmounted }, claude: s.config.claude, port: s.config.port, demo: s.config.demo });
    await s.evidence.scan(false);
    s.system.sample(false);
    return { saved: true, needsRestart, config: next, evidence: s.ctx.sources.get('evidence') };
  });

  r.post('/api/ingest/pause', async () => { await s.pause(); return { paused: true }; });
  r.post('/api/ingest/resume', async () => { await s.resume(); return { paused: false }; });

  // ------------------------------------------------------------ perf & diagnostics
  r.get('/api/perf', () => perfReport(s));
  r.get('/api/diagnostics', ({ res }) => {
    const logDir = join(s.ctx.dataDir, 'logs');
    const latestLog = existsSync(logDir) ? readdirSync(logDir).filter((f) => f.startsWith('app-')).sort().pop() : null;
    const bundle = redactDeep({
      generatedAt: nowIso(), version: pkg.version, node: process.versions.node, sqlite: db.get<{ v: string }>('SELECT sqlite_version() AS v')!.v, platform: process.platform,
      config: { ...s.config, notifications: { ...s.config.notifications, ntfyTopicUrl: s.config.notifications.ntfyTopicUrl ? '[set]' : '' } },
      sources: s.ctx.sources.list(), perf: perfReport(s), counts: tableCounts(s),
      appLogTail: latestLog ? readFileSync(join(logDir, latestLog), 'utf8').split('\n').slice(-300) : [],
    }).value;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="ottomc-diagnostics-${Date.now()}.json"`, 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(bundle, null, 2));
  });

  // ------------------------------------------------------------ backups (app data only)
  r.get('/api/backups', () => ({ backups: s.backups.list(), dir: s.backups.dir, keep: s.config.retention.backupsKeep }));
  r.post('/api/backups', async () => s.backups.create('manual'));
  r.post('/api/backups/:id/restore', ({ params, body }) => {
    const b = parse(z.object({ confirm: z.literal('RESTORE') }), body);
    void b;
    const res = s.backups.scheduleRestore(params.id);
    return { ...res, message: 'Restore scheduled. It is applied when Mission Control next starts (the current database is kept as *.pre-restore-<time>). Restart now to apply.' };
  });
  r.delete('/api/backups/:id', ({ params, query }) => {
    if (query.get('confirm') !== params.id) throw new HttpError(400, 'confirm', 'Pass ?confirm=<backup id> to delete an app backup');
    s.backups.deleteBackup(params.id);
    return { deleted: params.id };
  });

  // ------------------------------------------------------------ app-data deletion (never project data)
  r.post('/api/app-data/purge', ({ body }) => {
    const b = parse(z.object({ what: z.enum(['thumbnails', 'source-events', 'assistant-log', 'notifications']), source: z.string().optional(), confirm: z.literal('DELETE APP DATA') }), body);
    let removed = 0;
    if (b.what === 'thumbnails') {
      const dir = join(s.ctx.dataDir, 'thumbs');
      for (const f of readdirSync(dir)) { try { require_rm(join(dir, f)); removed++; } catch { /* in use */ } }
      db.run('UPDATE artifacts SET thumb = NULL');
    } else if (b.what === 'source-events') {
      if (!b.source) throw new HttpError(400, 'source', 'source required');
      db.tx(() => {
        const ids = db.all<{ id: string }>('SELECT id FROM events WHERE source_id = ?', b.source!);
        for (const e of ids) { const ref = db.get<{ rowid_fts: number }>("SELECT rowid_fts FROM search_refs WHERE kind = 'event' AND ref = ?", e.id); if (ref) db.run('DELETE FROM search_fts WHERE rowid = ?', ref.rowid_fts); }
        db.run("DELETE FROM search_refs WHERE kind = 'event' AND ref IN (SELECT id FROM events WHERE source_id = ?)", b.source!);
        db.run("DELETE FROM links WHERE from_kind = 'event' AND from_id IN (SELECT id FROM events WHERE source_id = ?)", b.source!);
        removed = Number(db.run('DELETE FROM events WHERE source_id = ?', b.source!).changes);
        db.run("DELETE FROM cursors WHERE key LIKE ?", `${b.source!.startsWith('claude') ? 'claude.tx' : b.source}%`);
      });
    } else if (b.what === 'assistant-log') removed = Number(db.run('DELETE FROM assistant_log').changes);
    else if (b.what === 'notifications') removed = Number(db.run('DELETE FROM notifications').changes);
    return { removed, effects: 'Removed from the app database and its search index only. Project files, Z: evidence, git history and memory files were not touched. Existing app backups still contain the old rows until they are pruned; re-ingestion can recreate source events.' };
  });

  r.get('/api/privacy', () => {
    const size = (p: string) => { try { return statSync(p).size; } catch { return 0; } };
    const dirSize = (d: string) => { try { return readdirSync(d).reduce((a, f) => a + size(join(d, f)), 0); } catch { return 0; } };
    return {
      dataDir: s.ctx.dataDir, database: { path: s.ctx.db.path, bytes: size(s.ctx.db.path) + size(s.ctx.db.path + '-wal') },
      thumbnailsBytes: dirSize(join(s.ctx.dataDir, 'thumbs')), backupsBytes: dirSize(join(s.ctx.dataDir, 'backups')),
      stored: [
        'Normalised events (titles, short redacted summaries, source references) from the configured sources only',
        'Commit metadata, numstat and messages (diffs are read from git on demand, not stored)',
        'Snapshots of the authority documents and BACKLOG.md (text) whenever they change',
        `Claude Code session metadata in "${s.config.claude.sessionMode}" mode: tool names, file paths, redacted command/prompt excerpts. Never tool results, never hidden reasoning`,
        'Memory file revisions (redacted) from when Mission Control first saw them',
        'Your journal entries, decision answers, card notes and their revision history',
        'Image thumbnails (generated copies) - originals are never modified',
      ],
      neverStored: ['The content of binary files', 'Anything in the project .gitignore', 'Secrets (redacted before storage)', 'Frozen archives'],
      leavesMachine: [
        s.config.ai.provider === 'claude-cli' ? `AI questions: the previewed evidence context is sent to Anthropic through the local Claude Code CLI (budget ${s.config.ai.maxUsdPerRequest} USD/request, ${s.config.ai.dailyUsdBudget} USD/day)` : 'AI: nothing (no provider configured)',
        s.config.notifications.ntfyTopicUrl ? 'Phone push: generic notification text to your configured ntfy URL (no project details)' : 'Phone push: nothing (not configured)',
        'Nothing else. The service binds 127.0.0.1 only.',
      ],
      redaction: 'Tokens, API keys, JWTs, private keys, URL credentials and KEY=VALUE secrets are replaced with [REDACTED:kind] before storage and again before AI transmission.',
    };
  });

  r.get('/api/requirements', () => {
    const p = fileURLToPath(new URL('../../docs/REQUIREMENTS.json', import.meta.url));
    return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : { items: [] };
  });

  // ------------------------------------------------------------ notifications & ui state
  r.get('/api/notifications', () => ({ items: db.all('SELECT * FROM notifications ORDER BY at DESC LIMIT 100'), unread: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL')!.n }));
  r.post('/api/notifications/read', () => { db.run('UPDATE notifications SET read_at = ? WHERE read_at IS NULL', nowIso()); return { ok: true }; });
  r.post('/api/notifications/test', async () => s.notifier.deliver('test-' + Date.now(), 'Mission Control', 'Test notification - notifications are working.'));

  r.get('/api/ui-state/:key', ({ params }) => ({ key: params.key, value: db.get<{ value: string }>('SELECT value FROM ui_state WHERE key = ?', params.key)?.value ?? null }));
  r.put('/api/ui-state/:key', ({ params, body }) => {
    if (!/^[\w.:-]{1,80}$/.test(params.key)) throw new HttpError(400, 'bad_key', 'invalid key');
    const b = parse(z.object({ value: z.string().max(10_000) }), body);
    db.run('INSERT OR REPLACE INTO ui_state (key, value, updated_at) VALUES (?,?,?)', params.key, b.value, nowIso());
    return { ok: true };
  });

  r.post('/api/system/shutdown', () => { setTimeout(() => void s.shutdown(0), 200); return { stopping: true }; });
  // exit code 75 = "restart me": scripts/start.ps1 relaunches on it; a bare `npm start` just stops
  r.post('/api/system/restart', () => { setTimeout(() => void s.shutdown(75), 200); return { restarting: true, note: 'Relaunches automatically when started with scripts/start.ps1 (or the autostart task). With plain npm start, start it again.' }; });
  r.post('/api/demo/reset', () => { resetDemo(s.ctx); return { reset: true }; });
  r.get('/api/system', () => ({ drives: s.system.drives, processes: { at: s.procs.at, ok: s.procs.ok, app: s.app.state, claudeProcesses: s.procs.byName(/^claude\.exe$/i).length }, sse: sseClients() }));
  r.get('/api/version', async () => ({ version: pkg.version, node: process.versions.node, git: (await run('git', ['--version'])).stdout.trim() }));
}

function require_rm(p: string) { rmSync(p); }

function sevRank(s: string): number { return ({ critical: 5, error: 4, warning: 3, notice: 2, info: 1, debug: 0 } as Record<string, number>)[s] ?? 0; }

export function excerptRoots(s: Services): string[] {
  return [s.config.project.root, s.config.evidence.root, ...memoryDirs(s)];
}
function memoryDirs(s: Services): string[] {
  const p = join(s.config.claude.home, 'projects');
  try { return readdirSync(p).map((d) => join(p, d, 'memory')).filter((d) => existsSync(d)); } catch { return []; }
}
export function canExcerpt(s: Services, file: string): boolean {
  if (!file || /\.jsonl$/i.test(file) || isSecretFile(file)) return false;
  if (s.config.project.frozenArchives.some((a) => isInside(file, a))) return false;
  if (/\.(uasset|umap|png|jpe?g|zip|dmp|dll|pdb|exe|webp|mp4)$/i.test(file)) return false;
  return excerptRoots(s).some((r) => isInside(file, r));
}

function tableCounts(s: Services) {
  const out: Record<string, number> = {};
  for (const t of ['events', 'commits', 'commit_files', 'backlog_items', 'decisions', 'journal', 'artifacts', 'sessions', 'memory_revisions', 'harness_runs', 'audit_log', 'search_fts']) out[t] = s.ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)!.n;
  return out;
}

export function perfReport(s: Services) {
  const lat = s.ctx.db.all<{ ms: number }>("SELECT (julianday(ingested_at) - julianday(json_extract(payload_json, '$.mtime'))) * 86400000.0 AS ms FROM events WHERE source_id = 'files' AND json_extract(payload_json, '$.detectedAtStartup') = 0 ORDER BY ingested_at DESC LIMIT 50");
  const sorted = lat.map((x) => x.ms).filter((x) => x !== null && x >= 0).sort((a, b) => a - b);
  const pct = (p: number) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]) : null);
  return {
    at: nowIso(), cpuPctOfOneCore: s.perf.cpuPct, rssMb: s.perf.rssMb, heapMb: s.perf.heapMb, startupMs: s.perf.startupMs, uptimeS: Math.round(process.uptime()),
    fileIngestLatencyMs: { samples: sorted.length, p50: pct(0.5), p95: pct(0.95), note: 'file mtime -> row committed (includes the 700 ms debounce)' },
    events: s.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')!.n, dbBytes: (() => { try { return statSync(s.ctx.db.path).size; } catch { return 0; } })(),
    sseClients: sseClients(), dataDir: DATA_DIR,
  };
}
