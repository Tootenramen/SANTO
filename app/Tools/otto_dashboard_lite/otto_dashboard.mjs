#!/usr/bin/env node
// otto_dashboard.mjs - the factory view. Read-only, localhost-only, zero dependencies (Node >= 18).
//
//   node otto_dashboard.mjs --root <project root> [--port 4720] [--host 127.0.0.1] [--demo]
//
// It reads files OTTO already writes (Saved/otto_orchestrator/status.json, switch.json, the sessions' CYCLES.md,
// BACKLOG.md, Saved/otto_cost.csv, the guard error log, the latest selfcheck evidence) and serves one page. It starts,
// stops and changes nothing: there is no write endpoint, and no request parameter ever becomes a file path.
// --demo serves a synthetic, clearly labelled state so the page can be seen and tested with no project behind it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import net from 'node:net';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt; };
const ROOT = path.resolve(arg('root', process.env.OTTO_ROOT || process.cwd()));
const PORT = Number(arg('port', process.env.OTTO_DASH_PORT || 4720));
const HOST = arg('host', '127.0.0.1');
const DEMO = argv.includes('--demo');
if (!['127.0.0.1', 'localhost', '::1'].includes(HOST) && !argv.includes('--allow-remote')) {
  console.error(`refusing to bind ${HOST}: this view is localhost-only (pass --allow-remote if you really mean it)`);
  process.exit(2);
}

const P = {
  status: path.join(ROOT, 'Saved', 'otto_orchestrator', 'status.json'),
  sw: path.join(ROOT, 'Saved', 'otto_orchestrator', 'switch.json'),
  evidence: path.join(ROOT, 'Saved', 'otto_orchestrator', 'evidence'),
  cycles: path.join(ROOT, 'Saved', 'otto_sessions', 'CYCLES.md'),
  backlog: path.join(ROOT, 'BACKLOG.md'),
  cost: path.join(ROOT, 'Saved', 'otto_cost.csv'),
  guardErr: path.join(ROOT, 'Saved', 'otto_orchestrator', 'guard_errors.log'),
  stop: path.join(ROOT, 'Tools', 'OTTO_STOP'),
  profile: path.join(ROOT, 'Tools', 'otto_profile.json'),
  categories: path.join(ROOT, 'Tools', 'otto_categories.json'),
};

// The registered lanes, so the board shows every worker as "queued" on a fresh project, before any status exists.
function registryList() {
  const r = readJson(P.categories);
  if (!r || r._unreadable || !Array.isArray(r.categories)) return [];
  return r.categories.map((c) => ({ id: String(c.id || ''), label: String(c.label || c.id || ''), agent: String(c.agent || ''), focus: String(c.focus || '').slice(0, 200) }))
    .filter((c) => c.id);
}

const readText = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/^﻿/, ''); } catch { return null; } };
const readJson = (p) => { const t = readText(p); if (t == null) return null; try { return JSON.parse(t); } catch { return { _unreadable: true }; } };
const mtimeMs = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return null; } };

function directorSection(md) {
  if (!md) return [];
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{1,4}\s.*FOR THE DIRECTOR/i.test(l));
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < lines.length && out.length < 40; i++) {
    if (/^#{1,2}\s/.test(lines[i])) break;
    const t = lines[i].trim();
    if (t && !/^-\s*\(nothing yet\)/i.test(t)) out.push(t.slice(0, 400));
  }
  return out;
}

function backlogProgress(md) {
  if (!md) return { done: 0, total: 0 };
  let done = 0, total = 0;
  for (const l of md.split(/\r?\n/)) {
    const m = /^\s*[-*]\s*\[([ xX])\]/.exec(l);
    if (m) { total++; if (m[1] !== ' ') done++; }
  }
  return { done, total };
}

function latestSelfcheck() {
  try {
    const f = fs.readdirSync(P.evidence).filter((n) => /^hook_selfcheck_.*\.txt$/.test(n)).sort().pop();
    if (!f) return null;
    const first = (readText(path.join(P.evidence, f)) || '').split(/\r?\n/)[0];
    const m = /(\d+) passed, (\d+) failed/.exec(first);
    return m ? { passed: Number(m[1]), failed: Number(m[2]), file: f } : null;
  } catch { return null; }
}

function costSummary() {
  const t = readText(P.cost);
  if (!t) return null;
  const rows = t.split(/\r?\n/).filter(Boolean);
  const head = (rows.shift() || '').split(',');
  const ix = (n) => head.indexOf(n);
  let input = 0, output = 0, cacheRead = 0, cacheWrite = 0, usd = 0, sessions = 0;
  const perCat = {};
  for (const r of rows) {
    const c = r.split(',');
    const num = (n) => Number(c[ix(n)]) || 0;
    input += num('input_tokens'); output += num('output_tokens');
    cacheRead += num('cache_read_tokens'); cacheWrite += num('cache_write_tokens');
    const u = num('usd_estimate'); usd += u; sessions++;
    const cat = c[ix('category')] || '-';
    perCat[cat] = (perCat[cat] || 0) + u;
  }
  return { sessions, input, output, cacheRead, cacheWrite, usd: Math.round(usd * 100) / 100, perCategory: perCat };
}

function gitHead(cb) {
  execFile('git', ['-C', ROOT, 'log', '-12', '--format=%h|%ad|%s', '--date=short'], { timeout: 4000, windowsHide: true }, (e, out) => {
    if (e) return cb([]);
    cb(String(out).split('\n').filter(Boolean).map((l) => { const [h, d, ...s] = l.split('|'); return { hash: h, date: d, subject: s.join('|').slice(0, 160) }; }));
  });
}


// ---- SANTO view: build items from BACKLOG.md and a LABASE reachability check (read-only) ------------------------
function santoItems(md) {
  if (!md) return [];
  const out = [];
  for (const l of md.split(/\r?\n/)) {
    const m = /^\s*[-*]\s*\[([ xX])\]\s*\*\*(SANTO-[A-Z0-9-]+)\s*(?:\(([a-z]+))?/.exec(l);
    if (!m) continue;
    const text = l.replace(/\*\*/g, '').replace(/^\s*[-*]\s*\[[ xX]\]\s*SANTO-[A-Z0-9-]+\s*(\([^)]*\)?)?\s*/, '');
    out.push({ id: m[2], lane: m[3] || '-', done: m[1] !== ' ', text: text.slice(0, 170) });
  }
  return out;
}
function tcpProbe(host, port, ms) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: ms });
    const end = (open) => { s.destroy(); resolve(open); };
    s.once('connect', () => end(true)); s.once('timeout', () => end(false)); s.once('error', () => end(false));
  });
}
async function labaseState() {
  const cfg = readJson(path.join(ROOT, 'Tools', 'santo_labase.json'));
  if (!cfg || cfg._unreadable || !cfg.host) return null;
  const ports = Array.isArray(cfg.ports) ? cfg.ports.map(Number).filter((n) => n > 0 && n < 65536).slice(0, 12) : [];
  const res = await Promise.all(ports.map(async (p) => ({ port: p, open: await tcpProbe(String(cfg.host), p, 700) })));
  return { host: String(cfg.host), ports: res, modelServerReachable: res.some((r) => r.open), checkedAt: new Date().toISOString() };
}

// ---- demo ---------------------------------------------------------------------------------------------------
function demoState() {
  const t = Date.now() / 1000;
  const wave = (a, b, p) => a + (b - a) * (0.5 + 0.5 * Math.sin(t / p));
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const mk = (id, label, state, ctx, cycle, deaths, refusals, mins) => ({
    id, label, agent: 'otto-' + id, state, detail: state === 'running' ? 'session live' : 'stopped by the category marker', driverAlive: state === 'running',
    contextPct: state === 'running' ? Math.round(ctx) : null, cycle, launches: cycle + 2, recentDriverDeaths: deaths, guardDenials: refusals,
    idle: false, lastSession: { cycle: cycle - 1, minutes: mins, exitCode: 0, handoffRewritten: true, ended: ago(40 + cycle) },
  });
  const workers = [
    mk('features', 'Features', 'running', wave(35, 78, 9), 14, 0, 12, 61),
    mk('quality', 'Quality', 'running', wave(20, 66, 7), 11, 0, 4, 38),
    mk('docs', 'Docs', 'running', wave(10, 52, 11), 6, 0, 1, 22),
    mk('infra', 'Infra', 'running', wave(40, 85, 8), 9, 1, 7, 74),
    mk('security', 'Security', 'stopped-category', 0, 3, 0, 2, 19),
    mk('release', 'Release', 'quarantined', 0, 2, 3, 9, 5),
  ];
  const evt = [
    '- 2026-10-11_1640  cycle 14 [features]  exit 0  61 min  handoff rewritten',
    '- 2026-10-11_1602  cycle 11 [quality]  exit 0  38 min  handoff rewritten',
    '- 2026-10-11_1528  cycle 9 [infra]  exit 0  74 min  handoff rewritten',
    '- 2026-10-11_1450  cycle 6 [docs]  exit 0  22 min  handoff rewritten  QUEUE IDLE declared',
    '- 2026-10-11_1411  cycle 2 [release]  exit 1  5 min  HANDOFF NOT REWRITTEN  FAILED',
    '- 2026-10-11_1340  cycle 13 [features]  exit 0  58 min  handoff rewritten',
    '- 2026-10-11_1255  cycle 3 [security]  exit 0  19 min  handoff rewritten',
  ];
  return {
    demo: true, root: '/demo/acme-checkout', project: 'acme-checkout', now: new Date().toISOString(), stopMarkerPresent: false,
    status: {
      mode: 'running', globalStop: false, at: new Date().toISOString(), problems: ['release: 3 driver deaths in 30 minutes, quarantined'],
      workers, locks: [{ name: 'build', holder: 'otto-features', ageMin: 11 }],
      checkouts: [{ path: 'src/billing/', holder: 'otto-features', ageMin: 11 }, { path: 'tests/billing/', holder: 'otto-quality', ageMin: 4 }, { path: 'docs/api.md', holder: 'otto-docs', ageMin: 2 }],
    },
    statusAgeSec: 6, switch: { global: { state: 'on', at: ago(300), by: 'otto_ctl.ps1 on' } },
    cycles: evt, backlog: { done: 41, total: 63 },
    director: ['D1 Choose the retry policy for failed payments (recommend: 3 attempts, exponential).', 'D2 Approve the schema migration window (recommend: Sunday 02:00).', 'D3 Is the legacy invoice export in scope for v2? (recommend: no)'],
    cost: { sessions: 46, input: 4210000, output: 1380000, cacheRead: 91000000, cacheWrite: 7300000, usd: 0, perCategory: { features: 0, quality: 0, docs: 0, infra: 0 } },
    guardErrors: [], profile: { name: 'node-web', launch_pct: 3, gated_scripts: ['otto_verify', 'otto_e2e'], gated_patterns: ['npm run dev'], build_tools: ['npm', 'tsc'] },
    selfcheck: { passed: 383, failed: 0, file: 'hook_selfcheck_demo.txt' },
    registry: workers.map((w) => ({ id: w.id, label: w.label, agent: w.agent, focus: '' })),
    commits: [
      { hash: 'a91f3c2', date: '2026-10-11', subject: 'billing: retries are idempotent; proven by the replay test (tests/billing/retry.test.ts: 14 ok)' },
      { hash: '77be0d4', date: '2026-10-11', subject: 'docs: the API page states the rate limits the code enforces' },
      { hash: '3c8a9e1', date: '2026-10-10', subject: 'infra: build cache key includes the lockfile hash' },
    ],
  };
}

function buildState(cb) {
  if (DEMO) return cb(demoState());
  const now = Date.now();
  const status = readJson(P.status);
  const statusAt = mtimeMs(P.status);
  const cyc = readText(P.cycles);
  const guard = readText(P.guardErr);
  const backlog = readText(P.backlog);
  labaseState().then((labase) => gitHead((commits) => cb({
    santo: { items: santoItems(backlog), labase },
    demo: false,
    root: ROOT,
    project: path.basename(ROOT),
    now: new Date(now).toISOString(),
    stopMarkerPresent: fs.existsSync(P.stop),
    status,
    statusAgeSec: statusAt ? Math.round((now - statusAt) / 1000) : null,
    switch: readJson(P.sw),
    cycles: cyc ? cyc.split(/\r?\n/).filter((l) => l.startsWith('-')).slice(-40).reverse() : [],
    backlog: backlogProgress(backlog),
    director: directorSection(backlog),
    cost: costSummary(),
    guardErrors: guard ? guard.split(/\r?\n/).filter(Boolean).slice(-10) : [],
    profile: readJson(P.profile),
    selfcheck: latestSelfcheck(),
    registry: registryList(),
    commits,
  })));
}

// read per request: a one-file page is cheap, and editing it never needs a restart
const PAGE_FILE = path.join(here, 'index.html');
const page = () => { try { return fs.readFileSync(PAGE_FILE, 'utf8'); } catch { return '<!doctype html><title>OTTO</title><p>index.html is missing next to otto_dashboard.mjs'; } };
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(body); };
  if (req.method !== 'GET') return send(405, 'text/plain', 'read-only');
  if (url === '/' || url === '/index.html') return send(200, 'text/html; charset=utf-8', page());
  if (url === '/api/state') return buildState((s) => send(200, 'application/json', JSON.stringify(s)));
  if (url === '/healthz') return send(200, 'text/plain', 'ok');
  return send(404, 'text/plain', 'not found');
});
server.listen(PORT, HOST, () => console.log(`OTTO dashboard  http://${HOST}:${PORT}/   root: ${ROOT}${DEMO ? '   (DEMO DATA)' : ''}`));
