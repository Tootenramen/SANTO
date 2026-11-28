import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, rmSync, readFileSync, existsSync, copyFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeCtx, tempDir, waitFor, sleep, pngHeader, fixture } from './helpers.ts';
import { FileSource } from '../server/sources/files.ts';
import { EvidenceSource } from '../server/sources/evidence.ts';
import { ClaudeSource } from '../server/sources/claude.ts';
import { LockSource } from '../server/sources/locks.ts';
import { GitSource } from '../server/sources/git.ts';
import { AppSource } from '../server/sources/app.ts';
import { ProcessMonitor } from '../server/core/processes.ts';
import { Actions } from '../server/actions/actions.ts';
import { parseBacklog, backlogCounts } from '../server/parsers/backlog.ts';

// the lock script this dashboard ships beside: deployed as <root>/Tools/otto_lock.sh (this folder is Tools/otto_dashboard/test),
// or as locks/otto_lock.sh in the OTTO repository; OTTO_LOCK_SH overrides.
const REAL_LOCK_SH = [process.env.OTTO_LOCK_SH, join(import.meta.dirname, '..', '..', 'otto_lock.sh'), join(import.meta.dirname, '..', '..', 'locks', 'otto_lock.sh')]
  .find((p) => p && existsSync(p)) ?? '';
const count = (ctx: ReturnType<typeof makeCtx>, where: string, ...p: string[]) => ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM events WHERE ${where}`, ...p)!.n;

test('file watcher: create/modify/revert/delete appear exactly once; restart adds nothing; exclusions hold', async () => {
  const root = tempDir('proj-');
  mkdirSync(join(root, 'Tools'), { recursive: true });
  mkdirSync(join(root, 'Content', 'vendor_pack'), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'Content/vendor_pack/\n');
  writeFileSync(join(root, 'Tools', 'existing.sh'), 'echo hi\n');
  writeFileSync(join(root, 'Tools', '.env'), 'API_KEY=sk-ant-api03-FAKEFAKEFAKEFAKEFAKE1234567890\n');
  const ctx = makeCtx({ project: { root, watch: ['Tools', 'Content'] } });
  const files = new FileSource(ctx);
  await files.start();
  assert.equal(count(ctx, "type = 'file.baseline'"), 1, 'first run is a silent baseline');
  assert.equal(count(ctx, "type LIKE 'file.%' AND type <> 'file.baseline'"), 0);
  const envRow = ctx.db.get<{ sha256: string | null; metadata_only: number }>("SELECT sha256, metadata_only FROM file_state WHERE path = 'Tools/.env'")!;
  assert.equal(envRow.sha256, null); assert.equal(envRow.metadata_only, 1, 'secret files are metadata only');

  const scratch = join(root, 'Tools', 'scratch.md');
  writeFileSync(scratch, 'v1\n');
  await waitFor(() => count(ctx, "type = 'file.created' AND json_extract(payload_json,'$.path') = 'Tools/scratch.md'") === 1);
  writeFileSync(scratch, 'v2\n');
  await waitFor(() => count(ctx, "type = 'file.modified' AND json_extract(payload_json,'$.path') = 'Tools/scratch.md'") === 1);
  writeFileSync(scratch, 'v2\n'); // identical content re-saved
  writeFileSync(join(root, 'Content', 'vendor_pack', 'rock.asset'), 'x'); // excluded by .gitignore
  await sleep(1500);
  writeFileSync(scratch, 'v1\n'); // revert to the first version
  await waitFor(() => count(ctx, "type = 'file.reverted'") === 1);
  rmSync(scratch);
  await waitFor(() => count(ctx, "type = 'file.deleted'") === 1);
  assert.equal(count(ctx, "json_extract(payload_json,'$.path') = 'Tools/scratch.md'"), 4, 'created, modified, reverted, deleted - nothing else');
  assert.equal(count(ctx, "json_extract(payload_json,'$.path') LIKE 'Content/vendor_pack%'"), 0);
  await files.stop();

  const again = new FileSource(ctx);
  await again.start();
  await again.stop();
  assert.equal(count(ctx, "json_extract(payload_json,'$.path') = 'Tools/scratch.md'"), 4, 'restart re-ingests nothing');
  const bytes = readFileSync(ctx.db.path).toString('latin1');
  assert.ok(!bytes.includes('FAKEFAKEFAKE'), '.env content never stored');
  ctx.cleanup();
});

test('evidence: nightly + report + suspect stills; unmounted keeps history', async () => {
  const root = tempDir('z-');
  mkdirSync(join(root, 'nightly', '2026-09-13_0212'), { recursive: true });
  mkdirSync(join(root, 'nightly', '2026-09-12_1601'), { recursive: true });
  mkdirSync(join(root, 'lookdev_checks_2026-09-13', 'stills'), { recursive: true });
  copyFileSync(fixture('RESULTS.green.md'), join(root, 'nightly', '2026-09-13_0212', 'RESULTS.md'));
  copyFileSync(fixture('RESULTS.green.md'), join(root, 'nightly', '2026-09-12_1601', 'RESULTS.md'));
  copyFileSync(fixture('REPORT.evening.md'), join(root, 'nightly', '2026-09-12_1601', 'REPORT.md'));
  for (const n of ['a', 'b', 'c']) writeFileSync(join(root, 'lookdev_checks_2026-09-13', 'stills', `${n}.png`), pngHeader(1355, 904));
  writeFileSync(join(root, 'lookdev_checks_2026-09-13', 'stills', 'B_NeonRain_hero_close.png'), pngHeader(47, 904));
  const ctx = makeCtx({ evidence: { root } });
  const ev = new EvidenceSource(ctx);
  await ev.scan(true);
  assert.equal(ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM harness_runs WHERE kind = 'nightly'")!.n, 2);
  assert.equal(ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM decisions WHERE origin = 'nightly_report' AND status = 'open'")!.n, 12);
  const suspects = ctx.db.all<{ path: string }>('SELECT path FROM artifacts WHERE suspect = 1');
  assert.equal(suspects.length, 1);
  assert.match(suspects[0].path, /B_NeonRain_hero_close\.png$/);
  const before = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM artifacts')!.n;
  ctx.config.evidence.simulateUnmounted = true;
  await ev.scan(false);
  assert.equal(ctx.sources.get('evidence')!.state, 'unmounted');
  assert.match(ctx.sources.get('evidence')!.detail!, /History intact: 7 artifacts/);
  assert.equal(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM artifacts WHERE present = 1')!.n, before, 'history intact');
  await ev.stop();
  ctx.cleanup();
});

test('Claude transcripts: tool calls, usage counted once per message, secrets redacted, relevance', async () => {
  const home = tempDir('claude-');
  const proj = join(home, 'projects', 'C--work-project');
  mkdirSync(join(proj, 'memory'), { recursive: true });
  const sid = '11111111-2222-3333-4444-555555555555';
  const ts = (s: number) => new Date(Date.UTC(2026, 8, 13, 10, 0, s)).toISOString();
  const lines = [
    { type: 'user', uuid: 'u1', timestamp: ts(0), sessionId: sid, cwd: 'C:\\work\\project', message: { role: 'user', content: 'Work on PROJECT. my key is sk-ant-api03-FAKEFAKEFAKEFAKEFAKE1234567890' } },
    { type: 'assistant', uuid: 'a1', timestamp: ts(1), sessionId: sid, message: { id: 'msg1', model: 'claude-opus-5', usage: { input_tokens: 10, output_tokens: 100 }, content: [{ type: 'thinking', thinking: 'SECRET-REASONING' }] } },
    { type: 'assistant', uuid: 'a2', timestamp: ts(2), sessionId: sid, message: { id: 'msg1', model: 'claude-opus-5', usage: { input_tokens: 10, output_tokens: 100 }, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'curl -u admin:hunter2-super-secret https://x', description: 'probe' } }] } },
    { type: 'user', uuid: 'u2', timestamp: ts(3), sessionId: sid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'boom' }] } },
    { type: 'assistant', uuid: 'a3', timestamp: ts(4), sessionId: sid, message: { id: 'msg2', model: 'claude-opus-5', usage: { input_tokens: 5, output_tokens: 7 }, content: [{ type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: 'C:\\Users\\gusta\\Documents\\01_Unreal\\01_UNREAL_PROJECTS\\PROJECT\\BACKLOG.md' } }, { type: 'text', text: 'Done. Stopping here.' }] } },
  ];
  writeFileSync(join(proj, `${sid}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  writeFileSync(join(proj, 'memory', 'fact.md'), '---\nname: test-fact\ndescription: a fact\nmetadata:\n  type: project\n---\nbody\n');
  const ctx = makeCtx({ claude: { home, relevanceKeywords: ['PROJECT'] } });
  const src = new ClaudeSource(ctx, new ProcessMonitor());
  await src.scanTranscripts(true);
  src.scanMemory(true);
  const s = ctx.db.get<Record<string, number | string>>('SELECT * FROM sessions WHERE id = ?', sid)!;
  assert.equal(s.relevant, 1);
  assert.equal(s.output_tokens, 107, 'msg1 usage counted once (100) + msg2 (7)');
  assert.equal(s.tool_calls, 2); assert.equal(s.tool_errors, 1);
  assert.equal(count(ctx, "type = 'claude.file_edit'"), 1);
  ctx.db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const bytes = readFileSync(ctx.db.path).toString('latin1');
  assert.ok(!bytes.includes('FAKEFAKEFAKE') && !bytes.includes('hunter2-super-secret'), 'secrets redacted');
  assert.ok(!bytes.includes('SECRET-REASONING'), 'thinking is never read');
  assert.equal(ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM memory_files')!.n, 1);
  // appending a line ingests only the new line
  appendFileSync(join(proj, `${sid}.jsonl`), JSON.stringify({ type: 'assistant', uuid: 'a4', timestamp: ts(9), sessionId: sid, message: { id: 'msg3', usage: { output_tokens: 3 }, content: [{ type: 'tool_use', id: 't3', name: 'Read', input: { file_path: 'x' } }] } }) + '\n');
  await src.scanTranscripts(false);
  assert.equal(ctx.db.get<{ n: number }>('SELECT output_tokens AS n FROM sessions WHERE id = ?', sid)!.n, 110);
  assert.equal(count(ctx, "source_id = 'claude-sessions' AND type LIKE 'claude.%'"), 6);
  await src.stop();
  ctx.cleanup();
});

test('locks: take/release via the real otto_lock.sh appear; >90 min shows stale', async () => {
  const root = tempDir('locks-');
  mkdirSync(join(root, 'Tools'), { recursive: true });
  copyFileSync(REAL_LOCK_SH, join(root, 'Tools', 'otto_lock.sh'));
  const ctx = makeCtx({ project: { root } });
  const locks = new LockSource(ctx);
  await locks.start();
  const bash = ctx.config.actions.bash;
  execFileSync(bash, [join(root, 'Tools', 'otto_lock.sh'), 'take', 'editor', 'test-agent', 'verify'], { cwd: root });
  await waitFor(() => count(ctx, "type = 'lock.taken'") === 1);
  execFileSync(bash, [join(root, 'Tools', 'otto_lock.sh'), 'release', 'editor', 'test-agent'], { cwd: root });
  await waitFor(() => count(ctx, "type = 'lock.released'") === 1);
  // an old claim: epoch 2 hours ago
  mkdirSync(join(root, '.otto_locks', 'checkouts'), { recursive: true });
  writeFileSync(join(root, '.otto_locks', 'checkouts', 'Content__Maps.claim'), `path=Content/Maps\nholder=otto-agent\nwhy=old\nepoch=${Math.floor(Date.now() / 1000) - 7200}\ntaken=x\n`);
  await waitFor(() => count(ctx, "type = 'lock.stale'") === 1);
  assert.equal(locks.snapshot().items.find((i) => i.path === 'Content/Maps')!.stale, true);
  await locks.stop();
  ctx.cleanup();
});

test('BACKLOG write-back: diff + lock check + commit only BACKLOG.md; refuses when checked out or dirty', async () => {
  const root = tempDir('repo-');
  mkdirSync(join(root, 'Tools'), { recursive: true });
  copyFileSync(REAL_LOCK_SH, join(root, 'Tools', 'otto_lock.sh'));
  copyFileSync(fixture('BACKLOG.snapshot.md'), join(root, 'BACKLOG.md'));
  writeFileSync(join(root, 'other.txt'), 'staged but unrelated\n');
  writeFileSync(join(root, '.gitignore'), '.otto_locks/\n');
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'test'); git('config', 'user.email', 't@example.com'); git('config', 'core.autocrlf', 'false');
  git('add', 'BACKLOG.md', 'Tools', '.gitignore'); git('commit', '-q', '-m', 'init');
  git('add', 'other.txt');
  const ctx = makeCtx({ project: { root } });
  const gitSrc = new GitSource(ctx);
  const locks = new LockSource(ctx);
  locks.poll(true);
  await gitSrc.refreshTree();
  const actions = new Actions(ctx, gitSrc, locks, new AppSource(ctx, new ProcessMonitor()));
  const req = { kind: 'backlog.edit', params: { itemKey: 'M1c:add-a-sustained-speed-measure', edit: 'tick', text: 'median speed SELFTEST PASS | 3 checks' } };
  const plan = await actions.plan(req);
  assert.equal(plan.blocked, null, JSON.stringify(plan.checks));
  assert.match(plan.diff!, /^\+- \[x\] \*\*Add a SUSTAINED-speed measure\*\*/m);
  await assert.rejects(actions.approve(plan.id, 'wrong!'), /confirmation code/);
  const res = await actions.approve(plan.id, plan.id.slice(0, 6));
  assert.equal(res.status, 'succeeded');
  const audit = ctx.db.get<{ commit_hash: string; output: string }>('SELECT commit_hash, output FROM audit_log WHERE id = ?', res.auditId)!;
  assert.match(audit.commit_hash, /^[0-9a-f]{40}$/);
  assert.equal(git('show', '--name-only', '--format=', audit.commit_hash).trim(), 'BACKLOG.md', 'only BACKLOG.md committed');
  assert.match(git('diff', '--cached', '--name-only'), /other\.txt/, 'unrelated staged work left alone');
  assert.equal(backlogCounts(parseBacklog(readFileSync(join(root, 'BACKLOG.md'), 'utf8'))).checked, 24);
  assert.ok(!existsSync(join(root, '.otto_locks', 'checkouts', 'BACKLOG.md.claim')), 'checked back in');
  // someone else holds it -> blocked
  execFileSync(ctx.config.actions.bash, [join(root, 'Tools', 'otto_lock.sh'), 'checkout', 'BACKLOG.md', 'otto-agent', 'editing'], { cwd: root });
  const blocked = await actions.plan({ kind: 'backlog.edit', params: { itemKey: 'M3:the-airport-district', edit: 'note', text: 'x' } });
  assert.match(blocked.blocked ?? '', /BLOCKED.*otto-agent/);
  await assert.rejects(actions.approve(blocked.id, blocked.id.slice(0, 6)), /blocked/);
  execFileSync(ctx.config.actions.bash, [join(root, 'Tools', 'otto_lock.sh'), 'checkin', 'BACKLOG.md', 'otto-agent'], { cwd: root });
  // uncommitted edit -> refused
  appendFileSync(join(root, 'BACKLOG.md'), '\n');
  await gitSrc.refreshTree();
  const dirty = await actions.plan({ kind: 'backlog.edit', params: { itemKey: 'M3:the-airport-district', edit: 'note', text: 'x' } });
  assert.match(dirty.blocked ?? '', /uncommitted work/);
  // unknown kinds are not allow-listed
  await assert.rejects(actions.plan({ kind: 'shell.exec', params: { cmd: 'rm -rf /' } }));
  ctx.cleanup();
});
