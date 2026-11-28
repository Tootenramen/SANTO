import { createServer } from 'node:http';
import { join } from 'node:path';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { loadConfig, DATA_DIR, type Config } from './config.ts';
import { Db } from './db/db.ts';
import { EventStore } from './core/events.ts';
import { SourceRegistry } from './core/sources.ts';
import { makeWorkstreamFor, type AppContext, type Adapter } from './core/ctx.ts';
import { ProcessMonitor } from './core/processes.ts';
import { lowerOwnPriority } from './core/proc.ts';
import { log } from './core/log.ts';
import { Router, checkRequest, securityHeaders, readBody, sendJson, HttpError } from './http/router.ts';
import { serveStatic } from './http/static.ts';
import { attachSse } from './http/sse.ts';
import { GitSource } from './sources/git.ts';
import { LockSource } from './sources/locks.ts';
import { FileSource } from './sources/files.ts';
import { DocsSource } from './sources/docs.ts';
import { EvidenceSource } from './sources/evidence.ts';
import { AppSource } from './sources/app.ts';
import { ClaudeSource } from './sources/claude.ts';
import { SystemSource } from './sources/system.ts';
import { OttoSource } from './sources/otto.ts';
import { Actions } from './actions/actions.ts';
import { Notifier } from './notify/notifier.ts';
import { Backups, applyPendingRestore } from './backup/backups.ts';
import { Assistant } from './assistant/assistant.ts';
import { Briefing } from './briefing/briefing.ts';
import { registerCore } from './http/api-core.ts';
import { registerWork } from './http/api-work.ts';
import { registerOps } from './http/api-ops.ts';
import { seedDemo } from './demo/demo.ts';

export interface Services {
  ctx: AppContext; procs: ProcessMonitor; git: GitSource; locks: LockSource; files: FileSource; docs: DocsSource; evidence: EvidenceSource;
  app: AppSource; claude: ClaudeSource; system: SystemSource; otto: OttoSource; actions: Actions; notifier: Notifier; backups: Backups; assistant: Assistant; briefing: Briefing;
  config: Config; configPath: string; configErrors: string[]; paused: boolean; pause(): Promise<void>; resume(): Promise<void>; shutdown(code?: number): Promise<void>;
  perf: { startMs: number; cpuPct: number | null; rssMb: number; heapMb: number; startupMs: number | null };
}

export async function boot(opts: { listen?: boolean; port?: number; dataDir?: string } = {}): Promise<Services> {
  const t0 = Date.now();
  lowerOwnPriority();
  const { config, path: configPath, errors } = loadConfig();
  const dbFile = join(opts.dataDir ?? DATA_DIR, config.demo ? 'demo.sqlite' : 'mission-control.sqlite');
  const restored = applyPendingRestore(opts.dataDir ?? DATA_DIR, dbFile);
  if (restored) log.info(`restore applied: ${restored}`);
  const db = new Db(dbFile);
  const mig = db.migrate();
  log.info(`database ${dbFile} schema v${mig.from} -> v${mig.to}${mig.backup ? ` (backup ${mig.backup})` : ''}`);
  const events = new EventStore(db);
  const sources = new SourceRegistry(db);
  const ctx: AppContext = { config, db, events, sources, dataDir: opts.dataDir ?? DATA_DIR, startedAt: new Date().toISOString(), workstreamFor: makeWorkstreamFor(config) };

  const procs = new ProcessMonitor();
  const locks = new LockSource(ctx);
  const git = new GitSource(ctx);
  const files = new FileSource(ctx);
  const docs = new DocsSource(ctx, files, git);
  files.onChange(() => git.scheduleTreeRefresh());
  const evidence = new EvidenceSource(ctx);
  const app = new AppSource(ctx, procs);
  const claude = new ClaudeSource(ctx, procs);
  const system = new SystemSource(ctx, procs);
  const otto = new OttoSource(ctx, procs, app);
  const actions = new Actions(ctx, git, locks, app);
  const notifier = new Notifier(ctx);
  const backups = new Backups(ctx);
  const assistant = new Assistant(ctx, git, locks, app, claude, system);
  const briefing = new Briefing(ctx, git, locks);

  const order: Array<[string, Adapter | { start(): Promise<void>; stop(): Promise<void> | void; id?: string }]> = config.demo
    ? []
    : [['locks', locks], ['git', git], ['files', files], ['docs', docs], ['evidence', evidence], ['app', app], ['claude', claude], ['system', system], ['otto', otto]];

  const svc: Services = {
    ctx, procs, git, locks, files, docs, evidence, app, claude, system, otto, actions, notifier, backups, assistant, briefing, config, configPath, configErrors: errors, paused: false,
    perf: { startMs: t0, cpuPct: null, rssMb: 0, heapMb: 0, startupMs: null },
    async pause() {
      svc.paused = true;
      for (const [, a] of order) await a.stop();
      for (const s of sources.list()) sources.set(s.id, 'disabled', 'Ingestion paused by the DIRECTOR');
      log.info('ingestion paused');
    },
    async resume() {
      svc.paused = false;
      await startAdapters();
      log.info('ingestion resumed');
    },
    async shutdown(code = 0) {
      log.info('shutting down');
      clearInterval(drift);
      clearInterval(perfTimer);
      clearTimeout(warmFirst);
      clearInterval(warmTimer);
      procs.stop();
      notifier.stop();
      for (const [, a] of order) { try { await a.stop(); } catch { /* keep going */ } }
      server?.close();
      db.close();
      if (opts.listen !== false) process.exit(code);
    },
  };

  if (config.demo) seedDemo(ctx);

  async function startAdapters() {
    if (!config.demo) await procs.start();
    for (const [name, a] of order) {
      if (config.disabledSources.includes(name)) { log.info(`source ${name} disabled by config`); continue; }
      const ts = Date.now();
      try { await a.start(); log.info(`source ${name} started in ${Date.now() - ts} ms`); }
      catch (e) { log.error(`source ${name} failed to start: ${(e as Error).stack}`); sources.set(name, 'error', null, (e as Error).message); }
    }
  }

  // ---- HTTP
  const router = new Router();
  registerCore(router, svc);
  registerWork(router, svc);
  registerOps(router, svc);
  const port = opts.port ?? config.port;
  let server: ReturnType<typeof createServer> | null = null;
  if (opts.listen !== false) {
    server = createServer(async (req, res) => {
      securityHeaders(res);
      try {
        const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
        // Claude Code hooks are not browsers: they authenticate with the per-install hook secret instead of CSRF.
        const isHook = url.pathname === '/api/hooks/claude' && !req.headers.origin && actions.hookSecretMatches(String(req.headers['x-project-hook'] || ''));
        checkRequest(req, port, isHook);
        if (url.pathname === '/api/stream') return attachSse(req, res);
        if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
        const m = router.match((req.method || 'GET').toUpperCase(), url.pathname);
        if (!m) throw new HttpError(404, 'not_found', `No route ${req.method} ${url.pathname}`);
        const body = await readBody(req);
        const out = await m.handler({ req, res, url, params: m.params, body, query: url.searchParams });
        if (res.headersSent || res.writableEnded) return;
        sendJson(res, 200, out ?? { ok: true });
      } catch (e) {
        const he = e instanceof HttpError ? e : null;
        if (!he) log.error(`http ${req.method} ${req.url}: ${(e as Error).stack}`);
        if (!res.headersSent) sendJson(res, he?.status ?? 500, { error: { code: he?.code ?? 'internal', message: he ? he.message : 'Internal error (see app log)', details: he?.details } });
        else res.end();
      }
    });
    server.keepAliveTimeout = 5000;
    await new Promise<void>((resolve, reject) => { server!.once('error', reject); server!.listen(port, '127.0.0.1', () => resolve()); });
    log.info(`Mission Control listening on http://127.0.0.1:${port}`);
    try { mkdirSync(join(config.project.root, 'Saved'), { recursive: true }); writeFileSync(join(config.project.root, 'Saved', 'otto_mission_control_url.txt'), `http://127.0.0.1:${port}/\n`); } catch { /* the project may be read-only: the log line above is the record */ }
  }

  void startAdapters().then(() => { svc.perf.startupMs = Date.now() - t0; log.info(`all sources started in ${svc.perf.startupMs} ms`); });
  // keep the spoken briefing rendered ahead of time (only changed sentences re-render; Piper runs below normal priority)
  const warmFirst = setTimeout(() => void briefing.warm(), 45_000);
  const warmTimer = setInterval(() => void briefing.warm(), 10 * 60_000);
  notifier.start();

  // ---- sleep / resume: a large timer drift means the machine slept; re-reconcile everything
  let last = Date.now();
  const drift = setInterval(() => {
    const now = Date.now();
    if (now - last > 70_000 && !svc.paused && !config.demo) {
      const gap = Math.round((now - last) / 1000);
      log.info(`resume detected (${gap}s gap) - reconciling`);
      events.emit({ source: 'system', sourceEventId: `resume:${now}`, type: 'system.resumed', occurredAt: new Date().toISOString(), title: `Mission Control resumed after ${gap}s (sleep or suspend)`, summary: 'Re-reconciled files, git, logs and evidence.', severity: 'info', status: 'completed', provenance: 'OBSERVED', payload: { gapSeconds: gap } });
      void files.reconcile(); void git.refreshAll(false); void evidence.scan(false); void claude.scanTranscripts(false);
    }
    last = now;
  }, 10_000);

  // ---- self-measurement (idle CPU / memory budgets are reported, not assumed)
  let cpuPrev = process.cpuUsage();
  let tPrev = Date.now();
  const perfTimer = setInterval(() => {
    const c = process.cpuUsage(cpuPrev);
    const dt = Date.now() - tPrev;
    svc.perf.cpuPct = +(((c.user + c.system) / 1000 / dt) * 100).toFixed(2);
    const m = process.memoryUsage();
    svc.perf.rssMb = Math.round(m.rss / 1048576);
    svc.perf.heapMb = Math.round(m.heapUsed / 1048576);
    cpuPrev = process.cpuUsage();
    tPrev = Date.now();
  }, 15_000);

  if (opts.listen !== false) {
    const stop = () => void svc.shutdown(0);
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    process.on('SIGBREAK', stop);
    process.on('uncaughtException', (e) => log.error(`uncaught: ${e.stack}`));
    process.on('unhandledRejection', (e) => log.error(`unhandled rejection: ${(e as Error)?.stack ?? e}`));
  }
  if (errors.length) errors.forEach((e) => log.warn(e));

  // Diagnostics only: OTTO_MC_PROFILE_SECONDS=N records a CPU profile of N seconds after OTTO_MC_PROFILE_DELAY
  // seconds and writes <dataDir>/idle.cpuprofile. Used to measure the idle-CPU budget, off by default.
  if (process.env.OTTO_MC_PROFILE_SECONDS) {
    const secs = Number(process.env.OTTO_MC_PROFILE_SECONDS);
    const delay = Number(process.env.OTTO_MC_PROFILE_DELAY ?? 120);
    setTimeout(async () => {
      const { Session } = await import('node:inspector/promises');
      const { writeFileSync } = await import('node:fs');
      const session = new Session();
      session.connect();
      await session.post('Profiler.enable');
      await session.post('Profiler.setSamplingInterval', { interval: 1000 });
      await session.post('Profiler.start');
      const cpu0 = process.cpuUsage();
      log.info(`profiling ${secs}s of CPU`);
      setTimeout(async () => {
        const { profile } = await session.post('Profiler.stop');
        const c = process.cpuUsage(cpu0);
        writeFileSync(join(ctx.dataDir, 'idle.cpuprofile'), JSON.stringify(profile));
        log.info(`profile written: cpu ${(((c.user + c.system) / 1000) / (secs * 1000) * 100).toFixed(2)}% of one core over ${secs}s`);
        session.disconnect();
      }, secs * 1000);
    }, delay * 1000);
  }
  return svc;
}

const isMain = process.argv[1] && import.meta.url.toLowerCase().endsWith(process.argv[1].replace(/\\/g, '/').toLowerCase().split('/').slice(-2).join('/'));
if (isMain && !process.env.OTTO_MC_NO_AUTOSTART) {
  if (!existsSync(join(import.meta.dirname, '..', 'dist', 'web', 'index.html'))) log.warn('dist/web missing - run `npm run build:web` (the API still works)');
  boot().catch((e) => { log.error(`boot failed: ${(e as Error).stack}`); process.exit(1); });
}
