import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { makeCtx, tempDir, pngHeader } from './helpers.ts';
import { redact, redactDeep, isSecretFile } from '../server/core/redact.ts';
import { parseIgnore, isIgnored } from '../server/core/glob.ts';
import { checkRequest, CSRF_TOKEN, HttpError } from '../server/http/router.ts';
import { safeResolve, PathDenied } from '../server/core/paths.ts';
import { imageSize, suspectStill } from '../server/core/images.ts';
import { indexSearch } from '../server/core/events.ts';
import { searchAll, ftsQuery } from '../server/http/search.ts';
import { Backups, applyPendingRestore, inspectBackup } from '../server/backup/backups.ts';
import { Db } from '../server/db/db.ts';
import { inQuietHours, kindFor } from '../server/notify/notifier.ts';
import { dayRange } from '../server/core/insights.ts';
import { speakable } from '../server/briefing/briefing.ts';

const SECRETS = ['sk-ant-api03-FAKEFAKEFAKEFAKEFAKE1234567890', 'ghp_FAKEfakeFAKEfakeFAKEfake1234567890ab', 'AKIAFAKEFAKEFAKEFAKE', 'hunter2-super-secret', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVzZXIifQ.c2lnbmF0dXJlLWZha2U'];

test('redaction removes seeded fake secrets', () => {
  const text = `key ${SECRETS[0]} token ${SECRETS[1]} aws ${SECRETS[2]} PASSWORD=${SECRETS[3]} jwt ${SECRETS[4]} url https://bob:pa55word@example.com/x -----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----`;
  const r = redact(text);
  for (const s of SECRETS) assert.ok(!r.text.includes(s), `leaked ${s.slice(0, 8)}`);
  assert.ok(!r.text.includes('pa55word'));
  assert.ok(!r.text.includes('abc\n-----END'));
  assert.ok(r.count >= 6, `count ${r.count}`);
  const deep = redactDeep({ a: [{ cmd: `curl -H "Authorization: Bearer ${'x'.repeat(30)}"` }] });
  assert.ok(!JSON.stringify(deep.value).includes('x'.repeat(30)));
  assert.equal(isSecretFile('Tools/.env'), true); assert.equal(isSecretFile('C:\\x\\.credentials.json'), true); assert.equal(isSecretFile('Tools/otto_lock.sh'), false);
});

test('seeded secrets never reach the database or its search index', () => {
  const ctx = makeCtx();
  ctx.events.emit({ source: 'test', sourceEventId: '1', type: 'claude.command', occurredAt: new Date().toISOString(), title: `Bash: export API_KEY=${SECRETS[3]}`, summary: `token ${SECRETS[0]}`, payload: { command: `git push https://u:${SECRETS[1]}@github.com` }, searchText: SECRETS[2] });
  ctx.db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const bytes = readFileSync(ctx.db.path).toString('latin1');
  for (const s of SECRETS.slice(0, 4)) assert.ok(!bytes.includes(s), `secret ${s.slice(0, 6)} found in DB bytes`);
  assert.equal(searchAll(ctx.db, 'hunter2').results.length, 0);
  ctx.cleanup();
});

test('duplicate ingestion creates no duplicates', () => {
  const ctx = makeCtx();
  const e = { source: 'git', sourceEventId: 'commit:abc', type: 'git.commit', occurredAt: '2026-09-13T00:00:00Z', title: 'x' };
  assert.equal(ctx.events.emit(e).inserted, true);
  assert.equal(ctx.events.emit(e).inserted, false);
  assert.equal(ctx.events.emit({ ...e, title: 'changed title' }).inserted, false, 'same source event id');
  assert.equal(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')!.n, 1);
  assert.equal(ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM search_refs WHERE kind = 'event'")!.n, 1);
  ctx.cleanup();
});

test('project .gitignore excludes vendor packs and build folders', () => {
  const rules = parseIgnore('bin/\n**/obj/\nvendor_pack/\ngenerated/preview_*\n/*Collections.png\n.otto_locks/\n*.tmp\n!keep.tmp');
  assert.equal(isIgnored(rules, 'vendor_pack/surfaces/x.asset'), true);
  assert.equal(isIgnored(rules, 'generated/preview_a.map'), true);
  assert.equal(isIgnored(rules, 'src/app/obj/build/a.o'), true);
  assert.equal(isIgnored(rules, 'QuarryCollections.png'), true);
  assert.equal(isIgnored(rules, 'src/main.map'), false);
  assert.equal(isIgnored(rules, 'a/keep.tmp'), false);
});

function fakeReq(o: { host?: string; method?: string; origin?: string; csrf?: string; site?: string }) {
  return { headers: { host: o.host ?? '127.0.0.1:4719', ...(o.origin ? { origin: o.origin } : {}), ...(o.csrf ? { 'x-project-csrf': o.csrf } : {}), ...(o.site ? { 'sec-fetch-site': o.site } : {}) }, method: o.method ?? 'GET' } as never;
}
const code = (fn: () => void) => { try { fn(); return 'ok'; } catch (e) { return (e as HttpError).status; } };

test('HTTP guard: Host allow-list (DNS rebinding), Origin and CSRF', () => {
  assert.equal(code(() => checkRequest(fakeReq({}), 4719)), 'ok');
  assert.equal(code(() => checkRequest(fakeReq({ host: 'evil.example:4719' }), 4719)), 421);
  assert.equal(code(() => checkRequest(fakeReq({ host: '192.168.1.188:4719' }), 4719)), 421);
  assert.equal(code(() => checkRequest(fakeReq({ method: 'POST' }), 4719)), 403);
  assert.equal(code(() => checkRequest(fakeReq({ method: 'POST', csrf: 'nope' }), 4719)), 403);
  assert.equal(code(() => checkRequest(fakeReq({ method: 'POST', csrf: CSRF_TOKEN }), 4719)), 'ok');
  assert.equal(code(() => checkRequest(fakeReq({ method: 'POST', csrf: CSRF_TOKEN, origin: 'https://evil.example' }), 4719)), 403);
  assert.equal(code(() => checkRequest(fakeReq({ method: 'POST', csrf: CSRF_TOKEN, site: 'cross-site' }), 4719)), 403);
  assert.equal(code(() => checkRequest(fakeReq({ method: 'GET', origin: 'https://evil.example' }), 4719)), 403);
});

test('path guard: traversal and junction escapes are refused', () => {
  const root = tempDir('root-');
  const outside = tempDir('outside-');
  mkdirSync(join(root, 'Saved'), { recursive: true });
  writeFileSync(join(outside, 'secret.txt'), 'x');
  assert.throws(() => safeResolve([root], '../' + outside.split(/[\\/]/).pop() + '/secret.txt', root), PathDenied);
  assert.throws(() => safeResolve([root], outside + '\\secret.txt'), PathDenied);
  try {
    symlinkSync(outside, join(root, 'Saved', 'link'), 'junction');
    assert.throws(() => safeResolve([root], join(root, 'Saved', 'link', 'secret.txt')), /escapes/);
  } catch (e) { if (!(e instanceof assert.AssertionError)) console.log('junction creation not permitted here:', (e as Error).message); else throw e; }
  assert.ok(safeResolve([root], join(root, 'Saved')));
});

test('suspect stills: the real 47x904 case is flagged, 1355x904 siblings are not', () => {
  const d = tempDir('img-');
  writeFileSync(join(d, 'narrow.png'), pngHeader(47, 904));
  assert.deepEqual(imageSize(join(d, 'narrow.png')), { width: 47, height: 904 });
  const siblings = [{ width: 1355, height: 904 }, { width: 1355, height: 904 }, { width: 1355, height: 904 }, { width: 47, height: 904 }];
  assert.match(suspectStill(47, 904, siblings)!, /47×904/);
  assert.equal(suspectStill(1355, 904, siblings), null);
  assert.equal(suspectStill(1600, 900, []), null);
});

test('journal entries are searchable; FTS input cannot inject syntax', () => {
  const ctx = makeCtx();
  indexSearch(ctx.db, 'journal', 'j1', 'Playtest: wall-run feels floaty', 'The router retries late on the second climb', '2026-09-13T00:00:00Z');
  assert.equal(searchAll(ctx.db, 'floaty').results[0].ref, 'j1');
  assert.equal(searchAll(ctx.db, 'retri').results.length, 1, 'prefix match');
  assert.doesNotThrow(() => searchAll(ctx.db, 'NEAR( "x" OR * ) AND -'));
  assert.equal(ftsQuery('a'), null);
  ctx.cleanup();
});

test('backup + tested restore recovers journal rows and attachments', async () => {
  const ctx = makeCtx();
  ctx.db.run("INSERT INTO journal (id, kind, title, body, author, author_kind, created_at, updated_at, occurred_at, rev) VALUES ('j1','decision','Keep night only','because emissive markers','DIRECTOR','human','t','t','2026-09-13T00:00:00Z',1)");
  writeFileSync(join(ctx.dataDir, 'attachments', 'ref.png'), pngHeader(10, 10));
  const backups = new Backups(ctx);
  const b = await backups.create('test');
  assert.equal(inspectBackup(b.file).ok, true);
  assert.equal(b.counts.journal, 1);
  backups.scheduleRestore(b.id);
  ctx.db.run('DELETE FROM journal');
  const dbPath = ctx.db.path;
  ctx.db.close();
  assert.equal(applyPendingRestore(ctx.dataDir, dbPath), b.id);
  const reopened = new Db(dbPath);
  assert.equal(reopened.get<{ title: string }>("SELECT title FROM journal WHERE id = 'j1'")!.title, 'Keep night only');
  reopened.close();
});

test('notifications: quiet hours wrap midnight; backfilled old events never notify', () => {
  assert.equal(inQuietHours(new Date(2026, 8, 13, 23, 30), '23:00', '07:00'), true);
  assert.equal(inQuietHours(new Date(2026, 8, 13, 6, 59), '23:00', '07:00'), true);
  assert.equal(inQuietHours(new Date(2026, 8, 13, 12, 0), '23:00', '07:00'), false);
  assert.equal(kindFor({ type: 'nightly.red', occurred_at: new Date().toISOString(), summary: null }), 'nightlyRed');
  assert.equal(kindFor({ type: 'nightly.red', occurred_at: '2026-01-01T00:00:00Z', summary: null }), null);
});

test('timezone day ranges and speakable briefing text', () => {
  const r = dayRange('2026-09-13', 'America/Chicago');
  assert.equal(r.from, '2026-09-13T05:00:00.000Z');
  assert.equal(r.to, '2026-09-14T05:00:00.000Z');
  assert.equal(speakable('commit `b88acfb547c9` at C:\\Users\\x\\a.log, 4240 uu/s'), 'commit a commit at a file, 4240 units per second');
});
