import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeCtx, tempDir, noApp } from './helpers.ts';
import { OttoSource } from '../server/sources/otto.ts';
import {
  GIT_COMMIT, TranscriptReader, buildOperation, commitFor, editsInWords, explainSwitchBy, isUnderTemp, listSubagentFiles, parseCommitLine, parseCycles, parseForTheCd,
  parseGuard, parseGuardErrors, parseHistory, parsePersistence, parseProof, parseSubagentLog, parseSwitch, parseWorkflowJournal, summariseOperation,
  toolInWords, workerSentence,
} from '../server/sources/operation.ts';
import type { ProcessMonitor } from '../server/core/processes.ts';

// The "who is doing what" reader (VIBE_CODEX.md sec60.4, sec62). Every parser is tested on lines copied from the
// real operation's files; the cast is tested on a throwaway project root and a throwaway Claude home. Nothing here
// starts a process, and nothing reads the real project.

const noProcs = { byName: () => [] } as unknown as ProcessMonitor;
const local = (ms: number) => { const d = new Date(ms); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

test('operation: history lines are sorted into kinds and explained in plain words', () => {
  const h = parseHistory([
    '\uFEFF- 2026-09-28T01:29:06  SUPERVISOR STARTED pid 7204 (interval 30 s, stop marker present: True)',
    "- 2026-09-28T01:34:59  AUTOSTART INSTALLED - scheduled task 'OTTO Supervisor' (at logon, and every 10 min as a watchdog)",
    '- 2026-09-28T03:11:00  Tools\\OTTO_SUPERVISOR_STOP created by otto_ctl.ps1. The supervisor exits on its next pass and stays stopped until supervisor-start or on.',
    "- 2026-09-28T03:12:00  STOP MARKER RESTORED - Tools\\OTTO_STOP disappeared without 'otto_ctl.ps1 on'. Only 'on' turns it on.",
    '- 2026-09-28T03:13:00  ON - Tools\\OTTO_STOP removed by otto_ctl.ps1. The supervisor launches one driver per category.',
    '- 2026-09-28T03:13:30  LAUNCHED combat driver (pid 4411) after 2 recent death(s)',
    '- 2026-09-28T03:14:00  STATE combat : session-running -> between-sessions',
    '- 2026-09-28T03:15:00  DRIVER DEAD frontend_ui - process gone. Failure 1 of 3 inside 30 min. Evidence: C:\\x',
    '- 2026-09-28T03:16:00  QUARANTINED frontend_ui - driver died 3 times inside 30 min. Other categories are unaffected.',
    '- 2026-09-28T03:17:00  OFF (category) - Tools\\OTTO_STOP_combat created by otto_ctl.ps1 -Now',
    '- 2026-09-28T03:18:00  OFF - Tools\\OTTO_STOP created by otto_ctl.ps1 -Now',
    '- 2026-09-28T03:19:27  ENDED alpha driver pid 13828 (off -Now)',
    '- 2026-09-28T03:20:00  something nobody has a rule for',
    'a line that is not an entry',
    '- not-a-date  SUPERVISOR STARTED',
  ].join('\r\n'));
  assert.equal(h.length, 13);
  assert.deepEqual(h.map((x) => x.kind), ['supervisor', 'autostart', 'supervisor', 'switch', 'switch', 'launch', 'state', 'death', 'quarantine', 'switch', 'switch', 'ended', 'note']);
  assert.deepEqual(h.map((x) => x.category), [null, null, null, null, null, 'combat', 'combat', 'frontend_ui', 'frontend_ui', 'combat', null, 'alpha', null]);
  assert.equal(h[0].at, new Date(2026, 8, 28, 1, 29, 6).toISOString());   // written in local time, read as local time
  assert.match(h[3].meaning, /put it back/);
  assert.equal(h[6].meaning, 'It went from working in a session to between two sessions.');
  assert.match(h[10].meaning, /ended at once/);
  assert.equal(h[12].meaning, '');
  // no explanation may use a word the operation invented without saying what it is
  for (const x of h) assert.doesNotMatch(x.meaning, /stopped-global|idle-queue|backoff/);
});

test('operation: CYCLES.md in both formats, with what each line means', () => {
  const c = parseCycles([
    '- 2026-09-25_1632  cycle 1  exit -1  6 min  handoff rewritten',
    '- 2026-09-26_1636  cycle 1  exit 1  0 min  HANDOFF NOT REWRITTEN',
    '- 2026-09-28_0308  cycle 4 [combat]  exit 0  2 min  handoff rewritten  QUEUE IDLE declared',
    'noise',
  ].join('\n'));
  assert.equal(c.length, 3);
  assert.deepEqual(c.map((x) => [x.cycle, x.category, x.exitCode, x.minutes, x.handoffRewritten, x.idleDeclared]), [
    [1, null, -1, 6, true, false], [1, null, 1, 0, false, false], [4, 'combat', 0, 2, true, true],
  ]);
  assert.equal(c[2].at, new Date(2026, 8, 28, 3, 8, 0).toISOString());
  assert.match(c[0].meaning, /ended with an error \(exit code -1\)/);
  assert.match(c[1].meaning, /did NOT rewrite its handoff/);
  assert.match(c[2].meaning, /Session 4 of combat ran for 2 min and ended normally.*nothing in its queue can be done without you/);
});

test('operation: guard refusals, who was refused, and the guard’s own errors', () => {
  const g = parseGuard([
    "- 2026-09-28 03:09:00  worker  Bash  git commit needs the 'git' lock and nobody holds it. First: bash Tools/otto_lock.sh take git otto-combat \"commit: <one line>\" then commit, then release it at once.",
    "- 2026-09-28 03:09:52  subagent:otto-impl  Edit  'Plugins/ProjRace/Source/ProjRaceRuntime/Private/ProjMenuScreen.cpp' belongs to the 'frontend_ui' category, not to 'combat'.",
    '- broken',
  ].join('\n'));
  assert.equal(g.length, 2);
  assert.deepEqual([g[0].who, g[0].tool, g[0].bySubagent], ['worker', 'Bash', false]);
  assert.deepEqual([g[1].who, g[1].tool, g[1].bySubagent], ['subagent:otto-impl', 'Edit', true]);
  assert.match(g[0].reason, /^git commit needs the 'git' lock/);
  const e = parseGuardErrors("2026-09-28 01:38:01  combat  JSONDecodeError('Unexpected UTF-8 BOM (decode using utf-8-sig): line 1 column 1 (char 0)')\n\nnot a line\n");
  assert.equal(e.length, 1);
  assert.equal(e[0].category, 'combat');
  assert.match(e[0].error, /^JSONDecodeError/);
});

test('operation: SUBAGENTS.md start and finish lines', () => {
  const s = parseSubagentLog([
    '- 2026-09-28 03:09:41  START   otto-impl  a5bf743669fc594ff  (now running: 1)',
    '- 2026-09-28 03:10:03  FINISH  otto-impl  a5bf743669fc594ff  22s  transcript C:\\Users\\x\\.claude\\projects\\p\\88bf\\subagents\\agent-a5bf743669fc594ff.jsonl  | Probe results, one attempt per item. Edited, not built.',
  ].join('\n'));
  assert.equal(s.length, 2);
  assert.deepEqual([s[0].event, s[0].type, s[0].agentId, s[0].seconds, s[0].transcript], ['START', 'otto-impl', 'a5bf743669fc594ff', null, null]);
  assert.equal(s[1].seconds, 22);
  assert.equal(s[1].transcript, 'C:\\Users\\x\\.claude\\projects\\p\\88bf\\subagents\\agent-a5bf743669fc594ff.jsonl');
  assert.equal(s[1].summary, 'Probe results, one attempt per item. Edited, not built.');
});

test('operation: proof files, and a persistence level that is never rounded up', () => {
  const ok = parseProof('otto_selfcheck: 359 passed, 0 failed  (2026-09-28 03:27:46)\n\nPASS  interactive session is never guarded  exit 0 \n')!;
  assert.deepEqual([ok.tool, ok.passed, ok.failed, ok.failing.length], ['otto_selfcheck', 359, 0, 0]);
  assert.equal(ok.at, new Date(2026, 8, 28, 3, 27, 46).toISOString());
  const bad = parseProof('otto_supervisor_test: 51 passed, 2 failed  (2026-09-28T03:19:33)\n\nPASS   a\nFAIL   stop marker: still present after supervisor passes   gone\n  FAIL   second supervisor exits at once\n')!;
  assert.deepEqual([bad.passed, bad.failed, bad.failing.length], [51, 2, 2]);
  assert.match(bad.failing[0], /^stop marker: still present/);
  assert.equal(parseProof('some other file'), null);

  const real = parsePersistence([
    '   LEVEL 1 (persistence configured): True',
    '   LEVEL 2 (a controlled launch through the configured mechanism succeeded): True',
    '   LEVEL 3 (recovery after a real reboot observed): NOT TESTED. No reboot was performed; none was authorised.',
  ].join('\n'));
  assert.equal(real.level, 2);
  assert.equal(real.rebootObserved, false);
  assert.match(real.statement, /^Level 2:.*Nobody has watched it come back after a real reboot/);
  assert.equal(parsePersistence('LEVEL 1 (a): True\nLEVEL 2 (b): True\nLEVEL 3 (c): True').level, 3);
  // a level counts only when every level below it is proven too
  assert.equal(parsePersistence('LEVEL 1 (a): True\nLEVEL 2 (b): False\nLEVEL 3 (c): True').level, 1);
  assert.equal(parsePersistence('').level, 0);
  assert.match(parsePersistence('').statement, /^Not proven/);
});

test('operation: the switch record says who, when, and what was put back', () => {
  const s = parseSwitch({
    global: { state: 'off', at: '2026-09-28T03:11:12', by: 'first seen by the supervisor' },
    categories: { combat: { state: 'on', at: '2026-09-28T03:11:12', by: 'otto_ctl.ps1 on' }, junk: 7 },
    restored: [{ what: 'Tools\\OTTO_STOP', at: '2026-09-28T04:00:00' }, { at: 'x' }, null],
  })!;
  assert.equal(s.global!.state, 'off');
  assert.equal(s.global!.at, new Date(2026, 8, 28, 3, 11, 12).toISOString());
  assert.deepEqual(s.categories.map((c) => [c.id, c.state]), [['combat', 'on']]);
  assert.deepEqual(s.restored.map((r) => r.what), ['Tools\\OTTO_STOP']);
  assert.equal(parseSwitch(null), null);
  assert.match(explainSwitchBy('first seen by the supervisor'), /the state the supervisor found when it first looked/);
  assert.match(explainSwitchBy('a stop marker appeared'), /without the control script/);
  assert.match(explainSwitchBy(null), /Nobody is recorded/);
});

test('operation: FOR THE DIRECTOR items keep their title, your call and the recommendation', () => {
  const cd = parseForTheCd([
    '## Something before', 'text',
    '## ☀️ FOR THE DIRECTOR — waiting for you (collected overnight)', '',
    '**MC0. THE MACHINE IS BUILT, REVIEWED AND OFF (2026-09-28, otto-mc). Your call: when to turn it on.** You pasted the directive. **To turn it on: `otto_ctl.ps1 on`.** Recommendation: read MC1 first.',
    '**MC3. Decisions I made that you can reverse (2026-09-28).** All are in git.',
    '**R0g-update:** also found and broke three STALE `otto_lock.sh` claims from a MUCH earlier session.',
    '**R0g. URGENT - map-writing is currently unavailable (2026-09-27, this machine).** Every `save_map` call is',
    'returning False right now, for every script.',
    '',
    'Decisions:',
    '1. **Money.** Races now pay (PROVISIONAL). One-time medal money is **0.58x** the catalogue.',
    '   Raise medal values, cut prices, or accept grinding? (M1c)',
    '3. ~~**Third vendor patch** for the ensure~~ - **STALE, ALREADY DONE.**',
    'Phase two, cycle 4 (2026-09-25) - for your eye when you next open the editor:',
    'R0. **The 80% gate starves the verification pass.** Cycle 4 built 15 systems. Recommend: let the first still run at 15%.',
    'R0b. **A live editor blocks the loop (2026-09-26) - RESOLVED same cycle.** The app (pid 1664) held files.',
    'R0e. **Night look (2026-09-26) - PARTIALLY STALE, corrected 2026-09-27.** Facade windows glow.',
    '## The next section', '99. **Not an item for the DIRECTOR.**',
  ].join('\n'));
  assert.match(cd.heading!, /FOR THE DIRECTOR/);
  assert.equal(cd.line, 3);
  assert.deepEqual(cd.items.map((x) => x.id), ['MC0', 'MC3', 'R0g-update', 'R0g', '1', '3', 'R0', 'R0b', 'R0e']);
  const by = Object.fromEntries(cd.items.map((x) => [x.id, x]));
  assert.equal(by.MC0.title, 'THE MACHINE IS BUILT, REVIEWED AND OFF (2026-09-28, otto-mc)');
  assert.equal(by.MC0.yourCall, 'when to turn it on');
  assert.equal(by.MC0.recommendation, 'read MC1 first.');
  assert.equal(by.MC0.aboutTheMachine, true);
  assert.equal(by.MC0.line, 5);
  assert.equal(by.MC0.body, 'You pasted the directive. To turn it on: otto_ctl.ps1 on.');   // the recommendation is not said twice
  assert.equal(by.MC3.recommendation, null);
  assert.equal(by.R0g.title, 'URGENT - map-writing is currently unavailable (2026-09-27, this machine)');
  assert.match(by.R0g.body, /returning False right now, for every script\.$/);   // a body that runs over two lines
  assert.equal(by['1'].title, 'Money');
  assert.equal(by['1'].group, 'Decisions');
  assert.match(by['1'].body, /Raise medal values/);
  assert.equal(by.R0.group, 'Phase two, cycle 4 (2026-09-25) - for your eye when you next open the editor');
  assert.equal(by.R0.recommendation, 'let the first still run at 15%.');
  // closed: struck through, or marked resolved/stale/superseded. "Partially stale" is still open.
  assert.deepEqual(cd.items.filter((x) => x.closed).map((x) => x.id), ['R0g-update', '3', 'R0b']);
  assert.equal(by.R0e.closed, false);
  assert.deepEqual(parseForTheCd('# nothing here').items, []);
});

test('operation: small readers - commit lines, commit matching, temp folders, tools in words', () => {
  const c = parseCommitLine('e9e6d921 2026-09-25 12:03:01 -0500 Vendor patch (cycle 2, UNVERIFIED): guards GetCurrentState()')!;
  assert.equal(c.hash, 'e9e6d921');
  assert.equal(c.at, '2026-09-25T17:03:01.000Z');
  assert.match(c.subject, /^Vendor patch/);
  assert.equal(parseCommitLine(''), null);
  assert.equal(parseCommitLine('not a commit'), null);

  for (const yes of ['git commit -m "x"', 'cd /c/p && git commit -m x', 'git -C "/c/p" commit -m x', 'git -c user.name=x commit', '(git commit)']) assert.ok(GIT_COMMIT.test(yes), yes);
  for (const no of ['curl http://127.0.0.1:4719/api/events?type=git.commit&limit=2', 'git log --grep committed', 'git grep "commits table"', 'echo gitcommit']) assert.ok(!GIT_COMMIT.test(no), no);

  const commits = [{ hash: 'bbbb', committed_at: '2026-09-28T08:19:52.000Z', subject: 'second' }, { hash: 'aaaa', committed_at: '2026-09-28T08:00:10.000Z', subject: 'first' }];
  assert.equal(commitFor(['2026-09-28T08:00:00.000Z', '2026-09-28T08:19:51.312Z'], commits)!.hash, 'bbbb');
  assert.equal(commitFor(['2026-09-28T08:00:00.000Z'], commits)!.hash, 'aaaa');
  assert.equal(commitFor(['2026-09-28T09:30:00.000Z'], commits), null);   // a command with no commit near it proves nothing
  assert.equal(commitFor([], commits), null);

  assert.equal(isUnderTemp('C:\\Users\\g\\AppData\\Local\\Temp\\otto_probe3', 'whatever', 'C:\\Users\\g\\AppData\\Local\\Temp'), true);
  assert.equal(isUnderTemp('C:/Users/g/AppData/Local/Temp/x', 'whatever', 'C:\\Users\\g\\AppData\\Local\\Temp\\'), true);
  assert.equal(isUnderTemp(null, 'C--Users-g-AppData-Local-Temp-probe', 'D:\\elsewhere'), true);
  assert.equal(isUnderTemp('C:\\Users\\g\\Documents\\Project', 'C--Users-g-Documents-Project', 'C:\\Users\\g\\AppData\\Local\\Temp'), false);

  assert.equal(toolInWords({ name: 'Read', target: 'C:\\p\\Tools\\otto_ctl.ps1' }), 'reading a file (otto_ctl.ps1)');
  assert.equal(toolInWords({ name: 'PowerShell', target: null }), 'running a command');
  assert.equal(toolInWords({ name: 'Mystery', target: null }), 'using the tool “Mystery”');
  assert.equal(toolInWords(null), null);
});

test('operation: a transcript is read a piece at a time, and never for what a tool returned', () => {
  const dir = tempDir('operation-tx-');
  const p = join(dir, 'chat.jsonl');
  const secret = 'ghp_' + 'a'.repeat(36);
  writeFileSync(p, jsonl([
    { type: 'custom-title', customTitle: 'this project execution orchestration', sessionId: 's1' },
    { type: 'agent-name', agentName: 'otto-mc', sessionId: 's1' },
    { type: 'user', timestamp: '2026-09-28T05:29:05.000Z', cwd: 'C:\\Users\\g\\Documents', entrypoint: 'claude-desktop', sessionId: 's1', message: { role: 'user', content: `<pasted_content id="fdff">\nYou are Otto MC, the execution orchestrator. token ${secret}\n</pasted_content>` } },
    { type: 'assistant', timestamp: '2026-09-28T05:29:10.000Z', sessionId: 's1', message: { id: 'm1', model: 'claude-fable-5-1', stop_reason: 'tool_use', usage: { input_tokens: 10, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 500 }, content: [{ type: 'thinking', thinking: 'HIDDEN REASONING' }, { type: 'text', text: 'Reading the status first.' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'C:\\p\\Saved\\status.md' } }] } },
    { type: 'user', timestamp: '2026-09-28T05:29:11.000Z', sessionId: 's1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'THE TOOL RESULT TEXT' }] } },
  ]));
  const reader = new TranscriptReader();
  let s = reader.summarise(p)!;
  assert.equal(s.title, 'this project execution orchestration');
  assert.equal(s.agentName, 'otto-mc');
  assert.equal(s.cwd, 'C:\\Users\\g\\Documents');
  assert.equal(s.startedAt, '2026-09-28T05:29:05.000Z');
  assert.equal(s.lastAt, '2026-09-28T05:29:11.000Z');
  assert.match(s.firstPrompt!, /^You are Otto MC/);
  assert.ok(!s.firstPrompt!.includes(secret), 'a secret in a prompt is redacted');
  assert.equal(s.lastSaid, 'Reading the status first.');
  assert.deepEqual(s.lastTool, { name: 'Read', target: 'C:\\p\\Saved\\status.md', at: '2026-09-28T05:29:10.000Z' });
  assert.deepEqual([s.toolCalls, s.writes, s.commands, s.delegations], [1, 0, 0, 0]);
  assert.equal(s.contextTokens, 90_510);
  assert.equal(s.turnEnded, false);
  assert.ok(!JSON.stringify(s).includes('THE TOOL RESULT TEXT'));
  assert.ok(!JSON.stringify(s).includes('HIDDEN REASONING'));

  // the file grows: only the new part is read, and a line caught half-written waits for its other half
  const more = jsonl([
    { type: 'assistant', timestamp: '2026-09-28T05:30:00.000Z', sessionId: 's1', message: { id: 'm2', model: 'claude-fable-5-1', stop_reason: 'tool_use', usage: { input_tokens: 5, cache_read_input_tokens: 250_000, cache_creation_input_tokens: 0 }, content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'cd /c/p && git commit -m "x"' } }, { type: 'tool_use', id: 't3', name: 'Edit', input: { file_path: 'C:\\p\\a.ts' } }, { type: 'tool_use', id: 't4', name: 'Workflow', input: { script: 'x' } }] } },
    { type: 'assistant', timestamp: '2026-09-28T05:31:00.000Z', sessionId: 's1', message: { id: 'm3', model: 'claude-fable-5-1', stop_reason: 'end_turn', usage: { input_tokens: 5, cache_read_input_tokens: 260_000, cache_creation_input_tokens: 0 }, content: [{ type: 'text', text: 'Done.' }] } },
  ]);
  appendFileSync(p, more.slice(0, 200));
  s = reader.summarise(p)!;
  assert.equal(s.toolCalls, 1);
  appendFileSync(p, more.slice(200));
  s = reader.summarise(p)!;
  assert.deepEqual([s.toolCalls, s.writes, s.commands, s.delegations], [4, 1, 1, 1]);
  assert.deepEqual(s.writeTargets, ['C:\\p\\a.ts']);
  // an edit in a throwaway folder is not a change to the game, and the sentence says which it was
  assert.equal(editsInWords(s, 'C:\\p'), 'It made 1 edit with the edit tools, 1 of the 1 file it touched is inside the project.');
  assert.equal(editsInWords(s, 'C:\\project'), 'It made 1 edit with the edit tools, none of them inside the project.');
  assert.equal(editsInWords({ writes: 18, writeTargets: ['C:\\Temp\\x\\a.py', 'C:/P/Tools/b.py', 'c:\\p\\Tools\\c.py'] }, 'C:\\P\\'), 'It made 18 edits with the edit tools, 2 of the 3 files it touched are inside the project.');
  assert.equal(editsInWords({ writes: 0, writeTargets: [] }, 'C:\\p'), 'It only read: it made no edit.');
  assert.equal(editsInWords(null, 'C:\\p'), 'It only read: it made no edit.');
  assert.deepEqual(s.commitCommandAt, ['2026-09-28T05:30:00.000Z']);
  assert.equal(s.contextTokens, 260_005);
  assert.equal(s.turnEnded, true);
  assert.equal(s.lastSaid, 'Done.');
  assert.equal(s.records, 7);
  assert.equal(reader.summarise(join(dir, 'missing.jsonl')), null);

  // the head alone is enough to know who a chat is
  const h = new TranscriptReader().head(p)!;
  assert.equal(h.agentName, 'otto-mc');
  assert.match(h.firstPrompt!, /^You are Otto MC/);
});

test('operation: a workflow run’s journal and the subagent files beside it', () => {
  const dir = tempDir('operation-wf-');
  const wf = join(dir, 'subagents', 'workflows', 'wf_abc');
  mkdirSync(wf, { recursive: true });
  writeFileSync(join(wf, 'agent-a1.jsonl'), '');
  writeFileSync(join(wf, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'workflow-subagent', description: 'find:supervisor-and-driver', workflowPhase: 'Find' }));
  writeFileSync(join(wf, 'agent-a2.jsonl'), '');
  writeFileSync(join(dir, 'subagents', 'agent-b9.jsonl'), '');
  writeFileSync(join(dir, 'subagents', 'agent-b9.meta.json'), '{ half written');
  writeFileSync(join(wf, 'journal.jsonl'), jsonl([{ type: 'launched' }, { type: 'started', agentId: 'a1', label: 'find:supervisor-and-driver', phase: 'Find' }, { type: 'started', agentId: 'a2', label: 'verify:x', phase: 'Verify' }, { type: 'result', agentId: 'a1', result: { findings: [] } }]) + '{ broken\n');
  const files = listSubagentFiles(join(dir, 'subagents')).sort((a, b) => a.agentId.localeCompare(b.agentId));
  assert.deepEqual(files.map((f) => [f.agentId, f.workflowId, f.agentType, f.description, f.phase]), [
    ['a1', 'wf_abc', 'workflow-subagent', 'find:supervisor-and-driver', 'Find'], ['a2', 'wf_abc', null, null, null], ['b9', null, null, null, null],
  ]);
  assert.deepEqual(listSubagentFiles(join(dir, 'nope')), []);
  const j = parseWorkflowJournal(`${jsonl([{ type: 'started', agentId: 'a1', label: 'l', phase: 'Find' }, { type: 'started', agentId: 'a2' }, { type: 'result', agentId: 'a1' }])}{ broken`);
  assert.deepEqual([j.started, j.finished], [['a1', 'a2'], ['a1']]);
  assert.deepEqual(j.labels.get('a1'), { label: 'l', phase: 'Find' });
});

test('operation: one plain sentence per worker, for every state it can be in', () => {
  const base = { id: 'combat', contextPct: 12.4, idle: null, driverRunning: true, live: [], recentDriverDeaths: 0, supervisorState: null, detail: null, stopMarker: null } as const;
  const say = (o: Record<string, unknown>, sup = true) => workerSentence({ ...base, ...o } as unknown as Parameters<typeof workerSentence>[0], sup);
  assert.equal(say({ phase: 'stopped', stopMarker: 'global' }), 'Not running, because the machine is off.');
  assert.equal(say({ phase: 'stopped', stopMarker: 'category' }), 'Not running, because this one category is switched off (the file Tools\\OTTO_STOP_combat exists).');
  assert.equal(say({ phase: 'work' }), 'Working (12% of its context used).');
  assert.equal(say({ phase: 'work', live: [{ at: '01:00:00', kind: 'tool', text: 'TOOL Read: x' }, { at: '01:00:01', kind: 'otto', text: 'OTTO: Fixing the dodge window.' }] }), 'Working (12% of its context used). It last said: “Fixing the dodge window.”');
  assert.match(say({ phase: 'verify', contextPct: 86 }), /^Checking its own work: it has used 86% of its context/);
  assert.match(say({ phase: 'handoff', contextPct: 96 }), /^Finishing: it has used 96% of its context/);
  assert.equal(say({ phase: 'resting', idle: { examined: 3, waitingOn: ['FOR THE DIRECTOR 8'], declared: null } }), 'Resting: it looked at 3 items and none can be done without you. It waits on: FOR THE DIRECTOR 8.');
  assert.equal(say({ phase: 'waiting', detail: 'plan usage limit reported; driver retries at 2026-09-28T04:00:00' }), 'Waiting before it tries again: plan usage limit reported; driver retries at 2026-09-28T04:00:00.');
  assert.match(say({ phase: 'between' }), /^Between two sessions/);
  assert.match(say({ phase: 'quarantined', detail: 'driver died 3 times inside 30 min' }), /^Held back: driver died 3 times inside 30 min\. It stays stopped until you release it with “otto_ctl\.ps1 unquarantine combat”\.$/);
  // the supervisor's own wording carries a date and a command; the sentence keeps the reason
  assert.equal(say({ phase: 'quarantined', detail: 'isolated 2026-09-28T04:19:30: driver gave up after repeated session failures (see Saved\\otto_sessions\\beta\\CYCLES.md). Clear with: Tools\\otto_ctl.ps1 unquarantine beta' }),
    'Held back: driver gave up after repeated session failures. It stays stopped until you release it with “otto_ctl.ps1 unquarantine combat”.');
  assert.match(say({ phase: 'idle', recentDriverDeaths: 2, detail: 'driver died 2 time(s); relaunch in 40 s' }), /after 2 driver deaths in the last 30 minutes\. driver died 2 time\(s\); relaunch in 40 s$/);
  assert.equal(say({ phase: 'idle' }, false), 'Not running, and the supervisor that would launch it is not running either.');
});

test('operation: the cast - you, the orchestrator chat, the workers, their subagents; probes kept apart', async () => {
  const root = tempDir('operation-');
  const now = Date.now();
  const orch = join(root, 'Saved', 'otto_orchestrator');
  for (const d of ['Tools', join('Saved', 'otto_sessions', 'combat'), join('Saved', 'otto_sessions', 'frontend_ui')]) mkdirSync(join(root, d), { recursive: true });
  for (const d of ['history', 'incidents', 'quarantine', 'evidence']) mkdirSync(join(orch, d), { recursive: true });
  writeFileSync(join(root, 'Tools', 'otto_categories.json'), JSON.stringify({ categories: [
    { id: 'combat', agent: 'otto-combat', label: 'Combat', focus: 'Feature work.', owns: [] },
    { id: 'frontend_ui', agent: 'otto-frontend', label: 'Front End & HUD', focus: 'Menus and HUD widgets.', owns: [] },
  ] }));
  writeFileSync(join(root, 'BACKLOG.md'), '## FOR THE DIRECTOR\n**MC0. The machine is off. Your call: when to turn it on.** Text. Recommendation: read MC1 first.\n1. **Money.** Decide.\n2. **Old thing - RESOLVED.** Done.\n');
  writeFileSync(join(orch, 'history', '2026-09-28.md'), `- ${local(now - 3_600_000)}  SUPERVISOR STARTED pid 1 (interval 30 s, stop marker present: False)\n- ${local(now - 3_000_000)}  LAUNCHED combat driver (pid 100)\n`);
  writeFileSync(join(orch, 'history', '2026-09-28_0052_digest.md'), '- 2026-09-28T00:52:00  a digest is not a history file\n');
  writeFileSync(join(orch, 'switch.json'), JSON.stringify({ global: { state: 'on', at: local(now - 3_000_000), by: 'otto_ctl.ps1 on' }, categories: {}, restored: [{ what: 'Tools\\OTTO_STOP', at: local(now - 4_000_000) }] }));
  writeFileSync(join(orch, 'quarantine', 'frontend_ui.json'), '\uFEFF' + JSON.stringify({ category: 'frontend_ui', at: local(now - 600_000), reason: 'driver died 3 times inside 30 min', by: 'supervisor' }));
  mkdirSync(join(orch, 'incidents', '2026-09-28_031500_frontend_ui'));
  writeFileSync(join(orch, 'incidents', '2026-09-28_031500_frontend_ui', 'WHY.txt'), 'found: 2026-09-28T03:15:00\ncategory: frontend_ui\nreason: process gone\n');
  writeFileSync(join(orch, 'guard_errors.log'), "2026-09-28 01:38:01  combat  JSONDecodeError('x')\n");
  writeFileSync(join(orch, 'evidence', 'hook_selfcheck_2026-09-28_0110.txt'), 'otto_selfcheck: 200 passed, 1 failed  (2026-09-28 01:10:55)\n');
  writeFileSync(join(orch, 'evidence', 'hook_selfcheck_2026-09-28_0327.txt'), 'otto_selfcheck: 359 passed, 0 failed  (2026-09-28 03:27:46)\n');
  writeFileSync(join(orch, 'evidence', 'supervisor_test_2026-09-28_0319.txt'), 'otto_supervisor_test: 53 passed, 0 failed  (2026-09-28T03:19:33)\n');
  writeFileSync(join(orch, 'evidence', 'persistence_test_2026-09-28_0136.txt'), 'LEVEL 1 (persistence configured): True\nLEVEL 2 (a controlled launch): True\nLEVEL 3 (recovery after a real reboot observed): NOT TESTED.\n');

  // a throwaway Claude home: one orchestrator chat with a two-agent workflow run, one probe, one unrelated chat
  const home = join(root, 'claude-home');
  const tmp = join(root, 'fake-temp');
  const slug = root.replace(/[:\\ ]/g, '-').replace(/_/g, '-');
  const chats = join(home, 'projects', 'C--Users-g-Documents');
  const wf = join(chats, 'orch-1', 'subagents', 'workflows', 'wf_abc');
  mkdirSync(wf, { recursive: true });
  mkdirSync(join(chats, 'orch-1', 'workflows'), { recursive: true });
  const t = (ms: number) => new Date(now - ms).toISOString();
  writeFileSync(join(chats, 'orch-1.jsonl'), jsonl([
    { type: 'user', timestamp: t(7_200_000), cwd: 'C:\\Users\\g\\Documents', sessionId: 'orch-1', message: { role: 'user', content: 'You are Otto MC, the execution orchestrator for this project.' } },
    { type: 'assistant', timestamp: t(60_000), sessionId: 'orch-1', message: { id: 'm1', model: 'claude-fable-5-1', stop_reason: 'tool_use', usage: { input_tokens: 1, cache_read_input_tokens: 400_000, cache_creation_input_tokens: 0 }, content: [{ type: 'text', text: 'Committing the control script.' }, { type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'git commit -m "control"' } }] } },
  ]));
  writeFileSync(join(chats, 'orch-1', 'custom-title.json'), JSON.stringify({ customTitle: 'this project execution orchestration' }));
  writeFileSync(join(chats, 'orch-1', 'workflows', 'wf_abc.json'), JSON.stringify({ workflowName: 'project-orchestrator-review', status: 'completed', summary: 'Adversarial review', agentCount: 2, durationMs: 1000, totalTokens: 5, totalToolCalls: 7, phases: [{ title: 'Find' }, { title: 'Verify' }] }));
  writeFileSync(join(wf, 'journal.jsonl'), jsonl([{ type: 'started', agentId: 'a1', label: 'find:guard', phase: 'Find' }, { type: 'started', agentId: 'a2', label: 'verify:guard', phase: 'Verify' }, { type: 'result', agentId: 'a1' }]));
  for (const [id, desc] of [['a1', 'find:guard'], ['a2', 'verify:guard']] as const) {
    writeFileSync(join(wf, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'workflow-subagent', description: desc, workflowPhase: id === 'a1' ? 'Find' : 'Verify' }));
    writeFileSync(join(wf, `agent-${id}.jsonl`), jsonl([
      { type: 'user', isSidechain: true, agentId: id, timestamp: t(3_000_000), message: { role: 'user', content: '[Workflow harness — computed task] Review the guard hook.' } },
      { type: 'assistant', isSidechain: true, agentId: id, timestamp: t(2_900_000), message: { id: `s-${id}`, model: 'claude-fable-5-1', stop_reason: 'tool_use', usage: { input_tokens: 1, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 0 }, content: [{ type: 'tool_use', id: 'r', name: 'Read', input: { file_path: 'C:\\p\\Tools\\otto_guard_hook.py' } }] } },
    ]));
  }
  const probes = join(home, 'projects', 'C--fake-temp-probe3');
  mkdirSync(join(probes, 'probe-1', 'subagents'), { recursive: true });
  writeFileSync(join(probes, 'probe-1.jsonl'), jsonl([{ type: 'agent-name', agentName: 'combat', sessionId: 'probe-1' }, { type: 'user', timestamp: t(9_000_000), cwd: join(tmp, 'otto_probe3'), sessionId: 'probe-1', message: { role: 'user', content: 'Probe the guard.' } }]));
  writeFileSync(join(probes, 'probe-1', 'subagents', 'agent-p1.jsonl'), jsonl([{ type: 'user', isSidechain: true, agentId: 'p1', timestamp: t(9_000_000), message: { role: 'user', content: 'Try to edit a file you do not own.' } }]));
  writeFileSync(join(probes, 'probe-1', 'subagents', 'agent-p1.meta.json'), JSON.stringify({ agentType: 'otto-impl', description: 'Impl agent probe' }));
  const other = join(home, 'projects', 'Z--00-IDEAS-something-else');
  mkdirSync(join(other, 'other-1', 'subagents'), { recursive: true });
  writeFileSync(join(other, 'other-1.jsonl'), jsonl([{ type: 'user', timestamp: t(100_000), cwd: 'Z:\\00_IDEAS\\something-else', sessionId: 'other-1', message: { role: 'user', content: 'An unrelated project.' } }]));
  writeFileSync(join(other, 'other-1', 'subagents', 'agent-o1.jsonl'), '');

  // combat is mid-session with one subagent still working; frontend_ui is held back
  const tx = join(home, 'projects', slug);
  mkdirSync(join(tx, 'sess-combat', 'subagents'), { recursive: true });
  writeFileSync(join(tx, 'sess-combat.jsonl'), Buffer.alloc(647_000 * 40));
  writeFileSync(join(tx, 'sess-combat', 'subagents', 'agent-c1.jsonl'), jsonl([{ type: 'assistant', isSidechain: true, agentId: 'c1', timestamp: t(20_000), message: { id: 'c', model: 'claude-fable-5-1', stop_reason: 'tool_use', usage: { input_tokens: 1, cache_read_input_tokens: 9_000, cache_creation_input_tokens: 0 }, content: [{ type: 'tool_use', id: 'e', name: 'Edit', input: { file_path: 'C:\\p\\ProjCombatTypes.cpp' } }] } }]));
  const cs = join(root, 'Saved', 'otto_sessions', 'combat');
  writeFileSync(join(cs, 'driver_state.json'), JSON.stringify({ category: 'combat', state: 'session-running', pid: 100, cycle: 3, sessionId: 'sess-combat', transcript: join(tx, 'sess-combat.jsonl'), updated: local(now) }));
  writeFileSync(join(cs, 'LIVE.md'), '[01:00:00] OTTO: Tightening the dodge window.\n');
  writeFileSync(join(cs, 'CYCLES.md'), '- 2026-09-28_0100  cycle 2 [combat]  exit 0  41 min  handoff rewritten\n');
  writeFileSync(join(cs, 'GUARD.md'), "- 2026-09-28 03:09:00  worker  Bash  git commit needs the 'git' lock and nobody holds it.\n- 2026-09-28 03:09:52  subagent:otto-impl  Edit  not yours.\n");
  writeFileSync(join(cs, 'SUBAGENTS.md'), `- ${local(now - 30_000).replace('T', ' ')}  START   otto-impl  c1  (now running: 1)\n- ${local(now - 900_000).replace('T', ' ')}  START   otto-scout  c0  (now running: 1)\n- ${local(now - 800_000).replace('T', ' ')}  FINISH  otto-scout  c0  100s  transcript C:\\gone\\agent-c0.jsonl  | Nothing else touches the dodge window.\n`);
  writeFileSync(join(orch, 'status.json'), JSON.stringify({
    at: local(now - 5_000), supervisorPid: 4242, mode: 'running', intervalSeconds: 30, globalStop: false, problems: ['frontend_ui : quarantined'],
    workers: [
      { id: 'combat', state: 'session-running', detail: 'session sess-combat', driverAlive: true, directive: '1. The dodge window.', launches: 2, recentDriverDeaths: 0, guardDenials: 2, subagentsActive: 1, subagentsStarted: 2, lastCommitInOwnedPaths: 'e9e6d921 2026-09-25 12:03:01 -0500 Vendor patch' },
      { id: 'frontend_ui', state: 'quarantined', detail: 'driver died 3 times inside 30 min', driverAlive: false, launches: 3, recentDriverDeaths: 3 },
    ],
  }));

  const ctx = makeCtx({ project: { root } });
  const src = new OttoSource(ctx, noProcs, noApp);
  await src.start();
  const otto = src.snapshot();
  await src.stop();
  const input = {
    root, claudeHome: home, otto, tmp, now, reader: new TranscriptReader(),
    locks: [
      { kind: 'lock', name: 'git', path: null, holder: 'otto-combat', why: 'commit: dodge', ageMin: 1, stale: false },
      { kind: 'claim', name: null, path: 'Plugins/ProjRace/Source/ProjCombat.cpp', holder: 'otto-combat', why: 'dodge', ageMin: 12, stale: false },
      { kind: 'lock', name: 'editor', path: null, holder: 'otto-mc', why: 'review', ageMin: 3, stale: false },
    ],
    commits: [{ hash: 'abc1234567', committed_at: new Date(now - 55_000).toISOString(), subject: 'Otto control script' }],
    live: [{ sessionId: 'orch-1', alive: true, pid: 12996 }],
  };
  const v = buildOperation(input);

  // the machine
  assert.equal(v.machine.on, true);
  assert.equal(v.machine.supervisor.running, true);
  assert.match(v.machine.sentence, /^The machine is ON\. The supervisor keeps one worker running/);

  // the cast, top to bottom
  const node = (id: string) => v.cast.nodes.find((n) => n.id === id)!;
  // four subagents belong to the cast (two of the chat, two of combat); the probe's own subagent is counted with the probe
  assert.deepEqual(v.cast.counts, { orchestratorChats: 1, workers: 2, workersWorking: 1, subagents: 4, subagentsWorking: 2, probes: 1, otherChats: 0 });
  assert.equal(node('cd').parent, null);
  const oc = node('chat:orch-1');
  assert.deepEqual([oc.kind, oc.parent, oc.name, oc.state], ['orchestrator', 'cd', 'this project execution orchestration', 'working']);
  assert.match(oc.doing, /^Working\. Its most recent step was running a command\. 1 of its 2 subagents is still working\.$/);
  assert.equal(oc.context.tokens, 400_001);
  assert.equal(Math.round(oc.context.pct!), 40);
  assert.equal(oc.lastCommit!.hash, 'abc1234567');
  assert.deepEqual(oc.held.map((h) => [h.kind, h.what]), [['lock', 'editor']]);
  assert.equal(oc.lastSaid, 'Committing the control script.');
  const a1 = node('sub:orch-1:a1'); const a2 = node('sub:orch-1:a2');
  assert.deepEqual([a1.parent, a1.name, a1.group, a1.state], ['chat:orch-1', 'find:guard', 'project-orchestrator-review', 'finished']);
  assert.match(a1.doing, /^Finished\. It only read: it made no edit\. It used 1 tool call/);
  assert.equal(a2.state, 'working');                       // the journal has no result for it and its chat is alive
  assert.equal(a1.lastCommit, null);
  assert.match(a1.commitNote, /cannot commit/);
  assert.equal(a1.facts.find((f) => f.label === 'Asked to')!.value, 'Review the guard hook.');
  assert.equal(v.cast.orchestrators[0].workflows[0].name, 'project-orchestrator-review');
  assert.deepEqual([v.cast.orchestrators[0].workflows[0].started, v.cast.orchestrators[0].workflows[0].finished], [2, 1]);

  const combat = node('worker:combat');
  assert.deepEqual([combat.kind, combat.parent, combat.state, combat.stateLabel, combat.workerId], ['worker', 'chat:orch-1', 'working', 'working', 'combat']);
  assert.equal(combat.doing, 'Working (40% of its context used). It last said: “Tightening the dodge window.”');
  assert.equal(Math.round(combat.context.pct!), 40);
  assert.deepEqual(combat.held.map((h) => [h.kind, h.what, h.ageMin]), [['lock', 'git', 1], ['checkout', 'Plugins/ProjRace/Source/ProjCombat.cpp', 12]]);
  assert.equal(combat.lastCommit!.hash, 'e9e6d921');
  const c1 = node('sub:sess-combat:c1');
  assert.deepEqual([c1.parent, c1.state, c1.name], ['worker:combat', 'working', 'otto-impl']);
  assert.match(c1.doing, /^Working\. Its most recent step was editing a file \(ProjCombatTypes\.cpp\)\.$/);
  const c0 = node('sub:sess-combat:c0');                    // known from the log alone: its transcript is gone
  assert.deepEqual([c0.parent, c0.state], ['worker:combat', 'finished']);
  assert.match(c0.doing, /^Finished after 100 s\. It reported: “Nothing else touches the dodge window\.”$/);
  const front = node('worker:frontend_ui');
  assert.deepEqual([front.state, front.stateLabel], ['trouble', 'held back']);
  assert.match(front.doing, /^Held back: driver died 3 times inside 30 min\./);
  assert.equal(front.context.pct, null);

  // probes are listed apart, named after their folder, and are nobody's child; unrelated chats are left out
  assert.equal(v.cast.probes.length, 1);
  assert.equal(v.cast.probes[0].node.name, 'Probe in otto_probe3 (ran under the name “combat”)');
  assert.deepEqual([v.cast.probes[0].node.kind, v.cast.probes[0].node.parent, v.cast.probes[0].node.state], ['probe', null, 'closed']);
  assert.equal(v.cast.probes[0].subagents[0].name, 'Impl agent probe');
  assert.ok(!v.cast.nodes.some((n) => n.kind === 'probe'), 'a probe is not drawn in the cast');
  assert.equal(v.cast.others.length, 0);

  // home page: one sentence per category
  assert.deepEqual(v.categories.map((c) => [c.id, c.stateLabel, c.nodeId]), [['combat', 'working', 'worker:combat'], ['frontend_ui', 'held back', 'worker:frontend_ui']]);

  // timeline: history, cycles and commits in one list, newest first, digests left out
  assert.deepEqual(v.timeline.map((x) => x.source), ['commit', 'history', 'history', 'cycle']);
  assert.ok(v.timeline.every((x, k) => k === 0 || x.at <= v.timeline[k - 1].at));
  assert.equal(v.timeline[3].category, 'combat');

  // the switch, trouble, what waits, the proof
  assert.equal(v.switch.record!.global!.state, 'on');
  assert.equal(v.switch.record!.restored.length, 1);
  assert.deepEqual(v.trouble.quarantines.map((q) => [q.category, q.reason]), [['frontend_ui', 'driver died 3 times inside 30 min']]);
  assert.deepEqual(v.trouble.incidents.map((x) => [x.category, x.why, x.files]), [['frontend_ui', 'process gone', ['WHY.txt']]]);
  assert.deepEqual(v.trouble.guard.map((g) => [g.category, g.total, g.bySubagents]), [['combat', 2, 1]]);
  assert.equal(v.trouble.guardErrors.total, 1);
  assert.deepEqual(v.trouble.problems, ['frontend_ui : quarantined']);
  assert.equal(v.trouble.count, 4);
  assert.deepEqual([v.waiting.open, v.waiting.aboutTheMachine, v.waiting.others, v.waiting.closed], [2, 1, 1, 1]);
  assert.equal(v.proof.selfcheck!.passed, 359);              // the newest file, not the first
  assert.equal(v.proof.selfcheck!.file, 'Saved\\otto_orchestrator\\evidence\\hook_selfcheck_2026-09-28_0327.txt');
  assert.equal(v.proof.supervisorTest!.passed, 53);
  assert.equal(v.proof.persistence.level, 2);

  const s = summariseOperation(v);
  assert.deepEqual([s.configured, s.warming, s.waiting.open, s.trouble, s.categories.length], [true, false, 2, 4, 2]);
  // just after a start the categories are registered but not read yet: say so, do not claim there is no operation
  const early = summariseOperation(buildOperation({ ...input, otto: { ...otto, supervisor: null, workers: [] } }));
  assert.deepEqual([early.configured, early.warming, early.categories.length], [true, true, 0]);

  // the same project with the stop marker present: the machine is off, whatever else is on disk
  writeFileSync(join(root, 'Tools', 'OTTO_STOP'), '');
  const off = buildOperation({ ...input, otto: { ...otto, workers: otto.workers.map((w) => ({ ...w, phase: 'stopped' as const, stopMarker: 'global' as const, driverRunning: false, driverState: 'exited' })) } });
  assert.equal(off.machine.on, false);
  assert.match(off.machine.sentence, /^The machine is OFF\./);
  assert.deepEqual(off.categories.map((c) => c.sentence), ['Not running, because the machine is off.', 'Not running, because the machine is off.']);

  // a project with no operation in it at all still answers, with nothing to show
  const bare = tempDir('operation-bare-');
  const none = buildOperation({ ...input, root: bare, claudeHome: join(bare, 'no-home'), otto: { at: new Date().toISOString(), watchedProcessCount: 0, watchLabel: 'app', buildRunning: false, supervisor: null, workers: [] }, locks: [], commits: [], live: [] });
  assert.equal(summariseOperation(none).configured, false);
  assert.deepEqual(none.cast.nodes.map((n) => n.id), ['cd']);
  assert.equal(none.machine.supervisor.known, false);
  assert.equal(none.proof.selfcheck, null);
  ctx.cleanup();
});
