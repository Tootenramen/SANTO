import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture } from './helpers.ts';
import { parseBacklog, backlogCounts, applyBacklogEdit } from '../server/parsers/backlog.ts';
import { parseNightlyResults, parseMorningReport, parseHarnessResult, askFirstTags } from '../server/parsers/reports.ts';
import { sections, tableRows } from '../server/parsers/markdown.ts';

const backlog = readFileSync(fixture('BACKLOG.snapshot.md'), 'utf8');

// Exact counts from the real BACKLOG.md as of 2026-09-13 (sha256 6c91feb6…). Counted independently by hand
// from the file; change the fixture and these numbers must be restated (rule 2: a test that cannot fail is not a test).
test('BACKLOG.md: exact section and item counts', () => {
  const c = backlogCounts(parseBacklog(backlog));
  assert.equal(c.milestones, 6, 'M1, M1c, M2, M3, M4, M5');
  assert.equal(c.bands, 4, 'P0..P3');
  assert.equal(c.items, 47);
  assert.equal(c.checked, 23);
  assert.equal(c.unchecked, 24);
  assert.equal(c.cdOpen, 1, 'only M3 airport district');
  assert.equal(c.cdAnswered, 6);
  assert.deepEqual(Object.fromEntries(Object.entries(c.bySection).map(([k, v]) => [k, [v.checked, v.total]])),
    { M1: [8, 10], M1c: [0, 4], M2: [4, 5], M3: [0, 3], M4: [0, 1], M5: [0, 1], P0: [0, 0], P1: [0, 4], P2: [0, 6], P3: [0, 2], DONE: [11, 11] });
});

test('BACKLOG.md: independent regex agrees with the parser', () => {
  const ticked = (backlog.match(/^- \[x\] /gm) || []).length;
  const open = (backlog.match(/^- \[ \] /gm) || []).length;
  const c = backlogCounts(parseBacklog(backlog));
  assert.equal(c.checked, ticked);
  assert.equal(c.unchecked, open);
});

test('BACKLOG.md: section metadata, open [DIRECTOR] item and a multi-line answer', () => {
  const doc = parseBacklog(backlog);
  const m1 = doc.sections.find((s) => s.key === 'M1')!;
  assert.equal(m1.statusNote, 'DONE except the headroom rule');
  assert.match(m1.proofLine!, /52 checks/);
  const airport = doc.items.find((i) => i.cdOpen)!;
  assert.equal(airport.key, 'M3:the-airport-district');
  const hero = doc.items.find((i) => i.key === 'P1:the-hero-stands-in-bind-pose-in-the-garage')!;
  assert.match(hero.cdAnswers[0], /retarget an idle; the static pose ships as the stand-in/);
  assert.ok(doc.items.some((i) => i.hashes.includes('ae9386a9')), 'commit hash cited in the Done section');
});

test('BACKLOG write-back: tick requires proof, preserves bytes elsewhere', () => {
  const key = 'M1c:add-a-sustained-speed-measure';
  assert.throws(() => applyBacklogEdit(backlog, { kind: 'tick', itemKey: key, date: '2026-09-13' }), /proof/);
  const out = applyBacklogEdit(backlog, { kind: 'tick', itemKey: key, text: 'SELFTEST PASS | 3 checks', date: '2026-09-13' });
  const c = backlogCounts(parseBacklog(out));
  assert.equal(c.checked, 24);
  assert.equal(out.split('\n').length, backlog.split('\n').length + 1, 'exactly one proof line added');
  assert.match(out, /Proof \(ticked by the DIRECTOR in Mission Control, 2026-09-13\): SELFTEST PASS \| 3 checks/);
  const cd = applyBacklogEdit(backlog, { kind: 'answer_cd', itemKey: 'M3:the-airport-district', text: 'four districts', date: '2026-09-13' });
  assert.equal(backlogCounts(parseBacklog(cd)).cdOpen, 0);
  assert.throws(() => applyBacklogEdit(backlog, { kind: 'answer_cd', itemKey: 'M1:currency-and-the-wallet', text: 'x', date: '2026-09-13' }), /no open \[DIRECTOR\]/);
});

test('nightly RESULTS.md: GREEN and RED with exact numbers', () => {
  const g = parseNightlyResults(readFileSync(fixture('RESULTS.green.md'), 'utf8'));
  assert.equal(g.verdict, 'GREEN'); assert.equal(g.passed, 14); assert.equal(g.failed, 0);
  assert.equal(g.commit, '42a61df4'); assert.equal(g.treeClean, true);
  assert.deepEqual(g.suites, { verdict: 'GREEN', passed: 6, total: 6 });
  assert.deepEqual(Object.fromEntries(g.selftests.map((s) => [s.test, s.checks])), { api: 4, worker: 3, billing: 52, auth: 21 });
  const r = parseNightlyResults(readFileSync(fixture('RESULTS.red.md'), 'utf8'));
  assert.equal(r.verdict, 'RED'); assert.equal(r.passed, 12); assert.equal(r.failed, 2);
  assert.equal(r.checks.filter((c) => !c.ok).length, 2);
  assert.equal(r.selftests.find((s) => s.test === 'worker')!.verdict, 'FAIL');
});

test('REPORT.md: numbered decisions in both formats', () => {
  const ev = parseMorningReport(readFileSync(fixture('REPORT.evening.md'), 'utf8'));
  assert.equal(ev.decisions.length, 12);
  assert.equal(ev.decisions[0].recommendation, 'ladder');
  assert.deepEqual(ev.decisions[0].options, ['ladder', 'free']);
  assert.equal(ev.decisions[10].recommendation, 'not yet');
  assert.deepEqual(askFirstTags(ev.decisions[10].raw).sort(), ['money', 'publishing']);
  assert.equal(ev.decisions[9].recommendation, null, '"your words" has no recommendation');
  const nt = parseMorningReport(readFileSync(fixture('REPORT.night.md'), 'utf8'));
  assert.equal(nt.decisions.length, 5);
  assert.match(nt.decisions[0].question, /^C\.1 — no flight in game one/);
  assert.deepEqual(nt.decisions[0].options, ['no', 'yes']);
});

test('harness RESULT.md', () => {
  const h = parseHarnessResult(readFileSync(fixture('RESULT.hubsoak.md'), 'utf8'));
  assert.equal(h.verdict, 'GREEN'); assert.equal(h.passed, 13); assert.equal(h.failed, 0); assert.equal(h.stamp, '2026-09-11_2313');
});

test('00_BIBLE.md: registers parse into tables', () => {
  const secs = sections(readFileSync(fixture('BIBLE.snapshot.md'), 'utf8'));
  const reg = secs.find((s) => s.heading.includes('PLACEHOLDER REGISTER'))!;
  assert.equal(tableRows(reg.body).length, 10, 'header + 9 placeholders');
  const con = secs.find((s) => s.heading.includes('CONTRADICTION REGISTER'))!;
  assert.equal(tableRows(con.body).length, 9, 'header + 8 contradictions');
});
