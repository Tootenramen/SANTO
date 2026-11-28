import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { makeCtx, tempDir, noApp } from './helpers.ts';
import { OttoSource, derivePhase, readDriverState, readIdle, readJson, readSupervisorStatus, staleAfterSec, tailLines } from '../server/sources/otto.ts';
import type { ProcessMonitor } from '../server/core/processes.ts';

// The supervised operation (VIBE_CODEX.md sec62) writes two files the adapter reads: a driver_state.json per worker
// and the supervisor's status.json. These tests build a throwaway project root and check what the adapter reports.
// No process is started: an empty process list stands in for ProcessMonitor.

const noProcs = { byName: () => [] } as unknown as ProcessMonitor;

function project(): { root: string; sess: (id: string) => string } {
  const root = tempDir('otto-');
  mkdirSync(join(root, 'Tools'), { recursive: true });
  mkdirSync(join(root, 'Saved', 'otto_orchestrator'), { recursive: true });
  writeFileSync(join(root, 'Tools', 'otto_categories.json'), JSON.stringify({
    orchestrator: { agent: 'otto-mc', owns: ['Tools/otto_*'] }, delegation: { enabled: true },
    categories: [
      { id: 'combat', agent: 'otto-combat', label: 'Combat', focus: 'feature work', owns: [] },
      { id: 'frontend_ui', agent: 'otto-frontend', label: 'Front End & HUD', focus: 'menus', owns: [] },
    ],
  }));
  const sess = (id: string) => { const d = join(root, 'Saved', 'otto_sessions', id); mkdirSync(d, { recursive: true }); return d; };
  return { root, sess };
}

const local = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

function status(root: string, o: { at: number; mode?: string; globalStop?: boolean; workers: Array<Record<string, unknown>>; problems?: string[] }): void {
  writeFileSync(join(root, 'Saved', 'otto_orchestrator', 'status.json'), JSON.stringify({
    at: local(o.at), supervisorPid: 4242, mode: o.mode ?? 'running', intervalSeconds: 30, globalStop: o.globalStop ?? false,
    problems: o.problems ?? [], workers: o.workers,
  }));
}

test('otto: phase comes from what the driver is doing, not from a marker or a guess', () => {
  const base = { contextPct: 10, sessionRunning: false, driverRunning: true, stopFilePresent: false, supervisorState: null };
  assert.equal(derivePhase({ ...base, driverState: 'session-running' }), 'work');
  assert.equal(derivePhase({ ...base, driverState: 'session-running', contextPct: 85 }), 'verify');
  assert.equal(derivePhase({ ...base, driverState: 'session-running', contextPct: 96 }), 'handoff');
  assert.equal(derivePhase({ ...base, driverState: 'between-sessions' }), 'between');
  assert.equal(derivePhase({ ...base, driverState: 'idle-queue' }), 'resting');
  for (const s of ['handoff-retry-wait', 'failure-backoff', 'usage-limit-wait']) assert.equal(derivePhase({ ...base, driverState: s }), 'waiting');
  // a quarantine outranks everything; a stop marker only describes a worker that has actually stopped
  assert.equal(derivePhase({ ...base, driverState: 'session-running', supervisorState: 'quarantined' }), 'quarantined');
  assert.equal(derivePhase({ ...base, driverState: 'session-running', stopFilePresent: true }), 'work');
  assert.equal(derivePhase({ ...base, driverRunning: false, driverState: 'exited', stopFilePresent: true }), 'stopped');
  assert.equal(derivePhase({ ...base, driverRunning: false, driverState: 'exited' }), 'idle');
  // a session with no driver (an orphan) is still shown as working, by its context
  assert.equal(derivePhase({ ...base, driverRunning: false, sessionRunning: true, driverState: 'session-running', contextPct: 90 }), 'verify');
  // the default loop writes no driver state: the original reading applies
  assert.equal(derivePhase({ ...base, driverState: null }), 'work');
});

test('otto: state files with a BOM, half-written or missing never throw', () => {
  const { root, sess } = project();
  const d = sess('combat');
  assert.equal(readDriverState(d), null);
  assert.equal(readSupervisorStatus(root), null);
  writeFileSync(join(d, 'driver_state.json'), '﻿' + JSON.stringify({ category: 'combat', state: 'idle-queue', pid: 77, cycle: 4, sessionId: 'abc', updated: '2026-09-28T01:00:00' }));
  assert.deepEqual(readDriverState(d), { state: 'idle-queue', pid: 77, sessionId: 'abc', cycle: 4, transcript: null, updated: '2026-09-28T01:00:00', exitReason: null, until: null });
  writeFileSync(join(d, 'driver_state.json'), '{ "category": "combat", "sta');
  assert.equal(readDriverState(d), null);
  writeFileSync(join(d, 'QUEUE_IDLE.json'), JSON.stringify({ declared: 'now', examined: [{ item: 'a', why_not_actionable: 'b' }, { item: 'c', why_not_actionable: 'd' }], waiting_on: ['DIRECTOR 13'] }));
  assert.deepEqual(readIdle(d), { examined: 2, waitingOn: ['DIRECTOR 13'], declared: 'now' });
  assert.equal(readJson(join(d, 'nope.json')), null);
});

test('otto: a supervisor that stopped writing shows as not running, not as frozen-healthy', () => {
  const { root } = project();
  const now = Date.now();
  status(root, { at: now - 20_000, workers: [{ id: 'combat', state: 'session-running', detail: 'x', driverAlive: true }] });
  let s = readSupervisorStatus(root, now)!;
  assert.equal(s.supervisor.stale, false);
  assert.equal(s.supervisor.pid, 4242);
  assert.equal(s.workers.get('combat')!.driverAlive, true);
  status(root, { at: now - 10 * 60_000, workers: [] });
  s = readSupervisorStatus(root, now)!;
  assert.equal(s.supervisor.stale, true);
  assert.ok(s.supervisor.ageSec >= 599 && s.supervisor.ageSec <= 601);
  // a one-shot reading is recent but nobody is keeping it fresh
  status(root, { at: now - 5_000, mode: 'dry-run', globalStop: true, workers: [], problems: ['combat : session quiet for 50 min'] });
  s = readSupervisorStatus(root, now)!;
  assert.equal(s.supervisor.stale, true);
  assert.equal(s.supervisor.machineOff, true);
  assert.deepEqual(s.supervisor.problems, ['combat : session quiet for 50 min']);
});

test('otto: how old a status may be follows the supervisor’s own interval', () => {
  assert.equal(staleAfterSec(30), 100);      // the default: three missed passes and a margin
  assert.equal(staleAfterSec(2), 20);        // a fast supervisor is not believed for minutes after it stops
  assert.equal(staleAfterSec(120), 150);     // never more than the old fixed limit
  assert.equal(staleAfterSec(null), 150);
  assert.equal(staleAfterSec(0), 150);
  const { root } = project();
  const now = Date.now();
  const write = (ageMs: number, intervalSeconds: number) => writeFileSync(join(root, 'Saved', 'otto_orchestrator', 'status.json'),
    JSON.stringify({ at: local(now - ageMs), supervisorPid: 1, mode: 'running', intervalSeconds, globalStop: true, problems: [], workers: [] }));
  write(44_000, 2);
  let s = readSupervisorStatus(root, now)!;
  assert.deepEqual([s.supervisor.stale, s.supervisor.intervalSec, s.supervisor.staleAfterSec], [true, 2, 20]);
  write(44_000, 30);
  s = readSupervisorStatus(root, now)!;
  assert.deepEqual([s.supervisor.stale, s.supervisor.intervalSec, s.supervisor.staleAfterSec], [false, 30, 100]);
  write(110_000, 30);
  assert.equal(readSupervisorStatus(root, now)!.supervisor.stale, true);
});

test('otto: tail of a large append-only feed reads only the end', () => {
  const dir = tempDir('otto-tail-');
  const p = join(dir, 'LIVE.md');
  const lines = Array.from({ length: 5000 }, (_, i) => `[01:00:00] TOOL Read: line ${i} ${'x'.repeat(120)}`);
  writeFileSync(p, '﻿' + lines.join('\n') + '\n');
  const t = tailLines(p, 40);
  assert.equal(t.length, 40);
  assert.equal(t[39], lines[4999]);
  assert.equal(t[0], lines[4960]);
  writeFileSync(p, 'one\ntwo\n');
  assert.deepEqual(tailLines(p, 40), ['one', 'two']);
  assert.deepEqual(tailLines(join(dir, 'missing.md'), 40), []);
});

test('otto: each worker is credited with the session its own driver pinned', async () => {
  const { root, sess } = project();
  const now = Date.now();
  // two workers mid-session, each with its own pinned transcript of a different size
  const tdir = join(root, 'transcripts'); mkdirSync(tdir);
  const sizes: Record<string, number> = { combat: 647_000 * 12, frontend_ui: 647_000 * 86 };
  for (const id of ['combat', 'frontend_ui']) {
    const tp = join(tdir, `sess-${id}.jsonl`);
    writeFileSync(tp, Buffer.alloc(sizes[id]));
    writeFileSync(join(sess(id), 'driver_state.json'), JSON.stringify({ category: id, state: 'session-running', pid: 100, cycle: 7, sessionId: `sess-${id}`, transcript: tp, updated: local(now) }));
    writeFileSync(join(sess(id), 'LIVE.md'), `[01:00:00] OTTO: working in ${id}\n[01:00:01] TOOL Read: x\n`);
    writeFileSync(join(sess(id), 'hook_state.json'), JSON.stringify({ session: `sess-${id}`, blocks: id === 'combat' ? 3 : 0, last_pct: 11.5 }));
  }
  writeFileSync(join(sess('combat'), 'CYCLES.md'), '﻿- 2026-09-28_0100  cycle 6 [combat]  exit 0  41 min  handoff rewritten\n');
  status(root, { at: now - 5_000, workers: [
    { id: 'combat', state: 'session-running', detail: 'session sess-combat', driverAlive: true, directive: '1. the first item', recentDriverDeaths: 1, guardDenials: 4, subagentsActive: 1, subagentsStarted: 3 },
    { id: 'frontend_ui', state: 'session-running', detail: 'session sess-frontend_ui', driverAlive: true, directive: '', recentDriverDeaths: 0, guardDenials: 0, subagentsActive: 0, subagentsStarted: 0 },
  ] });

  const ctx = makeCtx({ project: { root } });
  const src = new OttoSource(ctx, noProcs, noApp);
  await src.start();
  const d = src.snapshot();
  await src.stop();

  assert.equal(d.supervisor!.stale, false);
  assert.equal(d.supervisor!.machineOff, false);
  const combat = d.workers.find((w) => w.id === 'combat')!;
  const front = d.workers.find((w) => w.id === 'frontend_ui')!;
  assert.equal(combat.sessionId, 'sess-combat');
  assert.equal(front.sessionId, 'sess-frontend_ui');
  assert.equal(Math.round(combat.contextPct), 12);
  assert.equal(Math.round(front.contextPct), 86);
  assert.equal(combat.phase, 'work');
  assert.equal(front.phase, 'verify');
  // no claude or powershell process exists in this test: the driver is known to be alive from the supervisor alone
  assert.equal(combat.driverRunning, true);
  assert.equal(combat.sessionRunning, false);
  assert.equal(combat.cycle, 7);
  assert.equal(combat.hookBlocks, 3);
  assert.equal(combat.hookLastPct, 11.5);
  assert.equal(combat.guardDenials, 4);
  assert.equal(combat.subagentsActive, 1);
  assert.equal(combat.recentDriverDeaths, 1);
  assert.equal(combat.directive, '1. the first item');
  assert.equal(combat.live.length, 2);
  assert.equal(combat.live[0].kind, 'otto');
  assert.deepEqual(combat.cycles, ['- 2026-09-28_0100  cycle 6 [combat]  exit 0  41 min  handoff rewritten']);
  ctx.cleanup();
});

test('otto: off, resting and quarantined are told apart; a stale supervisor is not believed', async () => {
  const { root, sess } = project();
  const now = Date.now();
  writeFileSync(join(root, 'Tools', 'OTTO_STOP'), '');
  writeFileSync(join(sess('combat'), 'driver_state.json'), JSON.stringify({ category: 'combat', state: 'exited', exitReason: 'stop-marker', pid: 1, sessionId: 'old', updated: local(now) }));
  writeFileSync(join(sess('frontend_ui'), 'driver_state.json'), JSON.stringify({ category: 'frontend_ui', state: 'exited', exitReason: 'repeated-session-failure', pid: 2, updated: local(now) }));
  status(root, { at: now - 5_000, globalStop: true, workers: [
    { id: 'combat', state: 'stopped-global', detail: 'Tools\\OTTO_STOP is present; nothing is launched', driverAlive: false },
    { id: 'frontend_ui', state: 'quarantined', detail: 'driver gave up after repeated session failures', driverAlive: false },
  ] });
  const ctx = makeCtx({ project: { root } });
  let src = new OttoSource(ctx, noProcs, noApp);
  await src.start();
  let d = src.snapshot();
  await src.stop();
  assert.equal(d.supervisor!.machineOff, true);
  const combat = d.workers.find((w) => w.id === 'combat')!;
  assert.equal(combat.phase, 'stopped');
  assert.equal(combat.stopMarker, 'global');
  assert.equal(combat.driverRunning, false);
  assert.equal(combat.sessionId, null);          // an exited driver's old session is not shown as current
  assert.equal(combat.contextPct, 0);
  assert.equal(d.workers.find((w) => w.id === 'frontend_ui')!.phase, 'quarantined');

  // resting: the driver is alive and says its queue is exhausted
  writeFileSync(join(sess('combat'), 'driver_state.json'), JSON.stringify({ category: 'combat', state: 'idle-queue', pid: 1, updated: local(now) }));
  writeFileSync(join(sess('combat'), 'QUEUE_IDLE.json'), JSON.stringify({ examined: [{ item: 'Sword style', why_not_actionable: 'DIRECTOR decided: dormant' }], waiting_on: ['FOR THE DIRECTOR 8'] }));
  status(root, { at: now - 5_000, workers: [{ id: 'combat', state: 'idle-queue', detail: 'approved queue exhausted', driverAlive: true }] });
  src = new OttoSource(ctx, noProcs, noApp);
  await src.start();
  d = src.snapshot();
  await src.stop();
  const resting = d.workers.find((w) => w.id === 'combat')!;
  assert.equal(resting.phase, 'resting');
  assert.deepEqual(resting.idle, { examined: 1, waitingOn: ['FOR THE DIRECTOR 8'], declared: null });

  // the same status, ten minutes old: the supervisor is gone, so its "driver alive" is no longer evidence
  const p = join(root, 'Saved', 'otto_orchestrator', 'status.json');
  status(root, { at: now - 10 * 60_000, workers: [{ id: 'combat', state: 'idle-queue', detail: 'approved queue exhausted', driverAlive: true }] });
  utimesSync(p, new Date(now - 10 * 60_000), new Date(now - 10 * 60_000));
  src = new OttoSource(ctx, noProcs, noApp);
  await src.start();
  d = src.snapshot();
  await src.stop();
  assert.equal(d.supervisor!.stale, true);
  assert.equal(d.workers.find((w) => w.id === 'combat')!.driverRunning, false);
  ctx.cleanup();
});
