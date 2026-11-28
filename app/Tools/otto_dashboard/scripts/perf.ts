// Large-history test: 1,000,000 synthetic events in a SEPARATE temporary database (never the real one).
// Measures insert throughput and the exact queries the UI makes against a big history.
//   node scripts/perf.ts [count]
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, statSync, rmSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { Db } from '../server/db/db.ts';
import { stableId } from '../server/core/hash.ts';
import { searchAll } from '../server/http/search.ts';

const N = Number(process.argv[2] ?? 1_000_000);
const dir = join(tmpdir(), 'ottomc-perf');
mkdirSync(dir, { recursive: true });
const file = join(dir, `perf-${Date.now()}.sqlite`);
const db = new Db(file);
db.migrate();
const sources = ['git', 'files', 'app-processes', 'claude-sessions', 'evidence', 'locks', 'backlog'];
const types = ['git.commit', 'file.modified', 'app.started', 'claude.tool', 'nightly.green', 'lock.taken', 'backlog.ticked'];
const words = ['router', 'retry', 'billing', 'invoice', 'webhook', 'queue', 'cache', 'index', 'boost', 'challenge', 'nightly', 'release'];
const t0 = performance.now();
const ins = db.prepare(`INSERT INTO events (id, source_id, source_event_id, type, occurred_at, ingested_at, actor, title, summary, severity, provenance, workstream, payload_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
const fts = db.prepare('INSERT INTO search_fts (kind, ref, title, body, at) VALUES (?,?,?,?,?)');
const start = Date.parse('2025-01-01T00:00:00Z');
const BATCH = 50_000;
for (let i = 0; i < N; i += BATCH) {
  db.raw.exec('BEGIN');
  for (let k = i; k < Math.min(N, i + BATCH); k++) {
    const s = k % sources.length;
    const at = new Date(start + k * 20_000).toISOString();
    const id = stableId('perf', k);
    const title = `${words[k % words.length]} ${words[(k * 7) % words.length]} event ${k}`;
    ins.run(id, sources[s], `perf:${k}`, types[s], at, at, k % 3 ? 'OTTO' : 'DIRECTOR', title, `synthetic summary ${k}`, k % 97 === 0 ? 'error' : 'info', 'OBSERVED', `W${k % 13}`, '{"synthetic":true}');
    fts.run('event', id, title, `synthetic summary ${k}`, at);
  }
  db.raw.exec('COMMIT');
}
const insertMs = performance.now() - t0;
const q = (label: string, fn: () => unknown, runs = 5) => {
  const times: number[] = [];
  for (let r = 0; r < runs; r++) { const a = performance.now(); fn(); times.push(performance.now() - a); }
  times.sort((x, y) => x - y);
  return { label, medianMs: +times[Math.floor(runs / 2)].toFixed(1), maxMs: +times[runs - 1].toFixed(1) };
};
const cursorRow = db.get<{ occurred_at: string; id: string }>('SELECT occurred_at, id FROM events ORDER BY occurred_at DESC, id DESC LIMIT 1 OFFSET 500000')!;
const results = [
  q('latest 200 events (Live Activity first page)', () => db.all('SELECT * FROM events ORDER BY occurred_at DESC, id DESC LIMIT 200')),
  q('filter by source, latest 200', () => db.all("SELECT * FROM events WHERE source_id IN ('app-processes') ORDER BY occurred_at DESC, id DESC LIMIT 200")),
  q('minimum severity >= warning', () => db.all("SELECT * FROM events WHERE CASE severity WHEN 'critical' THEN 5 WHEN 'error' THEN 4 WHEN 'warning' THEN 3 ELSE 0 END >= 3 ORDER BY occurred_at DESC LIMIT 200")),
  q('cursor page 500,000 rows deep', () => db.all('SELECT * FROM events WHERE (occurred_at, id) < (?, ?) ORDER BY occurred_at DESC, id DESC LIMIT 200', cursorRow.occurred_at, cursorRow.id)),
  q('one day range (daily journal)', () => db.all("SELECT * FROM events WHERE occurred_at >= '2025-03-01T00:00:00Z' AND occurred_at < '2025-03-02T00:00:00Z'")),
  q('facets: count by source', () => db.all('SELECT source_id, COUNT(*) FROM events GROUP BY source_id'), 3),
  q('full-text search "router retry"', () => searchAll(db, 'router retry', { limit: 50 })),
];
db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
const report = { events: N, insertSeconds: +(insertMs / 1000).toFixed(1), insertPerSecond: Math.round(N / (insertMs / 1000)), dbMb: +(statSync(file).size / 1048576).toFixed(1), rssMb: Math.round(process.memoryUsage().rss / 1048576), queries: results, measuredAt: new Date().toISOString(), node: process.versions.node };
console.log(JSON.stringify(report, null, 2));
writeFileSync(new URL('../docs/perf-1m.json', import.meta.url), JSON.stringify(report, null, 2));
db.close();
rmSync(file, { force: true }); rmSync(file + '-wal', { force: true }); rmSync(file + '-shm', { force: true });
