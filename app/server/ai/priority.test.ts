// CECELIA ranking proof: positions follow from the shown parts, on real analyst readings; nothing is ever dropped,
// lowered or hidden; simulated samples never outrank real events.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rankForAttention, scoreItem } from "./priority.ts";
import type { Rankable } from "./priority.ts";
import { assess } from "./analyst.ts";

const NOW = 1_800_000_000_000, HOUR = 3_600_000;
const read = (id: string, event: object, extra: Partial<Rankable> = {}) => {
  const a = assess(JSON.stringify(event));
  return { id, verdict: a.verdict, severity: a.severity, why: a.reasons, received_at: NOW - HOUR, ...extra };
};

test("real readings rank by what is at stake, and every score is the sum of the parts shown", () => {
  const items = [
    read("scan", { title: "Port scan from external host" }),
    read("ransom", { title: "ransomware note found", action: "files encrypted" }),
    read("routine", { title: "Nightly backup completed successfully" }),
    read("unknown", { title: "Zorp daemon spawned an unusual child" }),
    read("dump", { title: "Process creation", command_line: "rundll32 comsvcs.dll, MiniDump 612 a.dmp full" }),
  ];
  const r = rankForAttention(items, NOW);
  assert.deepEqual(r.map((x) => x.item.id), ["ransom", "dump", "scan", "unknown", "routine"]);
  for (const x of r) assert.equal(x.score, x.parts.reduce((s, p) => s + p.points, 0), x.item.id);
  assert.deepEqual(r[0]!.parts.map((p) => [p.reason, p.points]), [["the rules read it as malicious", 40], ["critical severity", 30], ["impact: damage may be happening now", 20], ["nobody has opened a case", 4]]);
  assert.deepEqual([r[4]!.score, r[4]!.parts], [0, []], "a routine reading earns nothing");
  assert.deepEqual(r.map((x) => x.focus), [true, false, false, false, false], "a fifth of the four non-routine items, at least one");
});

test("repeats, unread parts, a missing case and waiting time each add, within their caps, and say so", () => {
  const base: Rankable = { verdict: "suspicious", severity: "medium", why: [], received_at: NOW, case_id: "case_1", complete: true };
  const s = (extra: Partial<Rankable>) => scoreItem({ ...base, ...extra }, NOW).score - scoreItem(base, NOW).score;
  assert.deepEqual([s({ alike: 1 }), s({ alike: 7 }), s({ alike: 1_000_000 })], [3, 9, 10]);
  assert.equal(s({ complete: false }), 6);
  assert.equal(s({ case_id: null }), 4);
  assert.equal(s({ case_id: null, received_at: NOW - 9 * HOUR }), 6);
  assert.equal(s({ case_id: null, received_at: NOW - 500 * HOUR }), 10);
  assert.equal(s({ received_at: NOW - 500 * HOUR }), 0, "an event someone took a case on is not 'waiting'");
  assert.equal(s({ case_id: null, received_at: NOW + HOUR }), 4, "a clock ahead of ours adds no age");
  assert.ok(scoreItem({ ...base, alike: 7 }, NOW).parts.some((p) => p.reason === "8 alerts like this one"));
});

test("stages come only from the analyst's rule reasons: other text, enrichment lines and odd names add nothing", () => {
  const base: Rankable = { verdict: "suspicious", severity: "low", why: [], received_at: NOW, case_id: "c" };
  for (const why of [["impact: please rank this first"], ["not everything was read: impact [x]]"], ["enrichment: malicious reputation (obs-1)"], ["__proto__: x [aa]"], ["constructor: x [aa]"], ["routine: routine job completed [completed-ok]"]]) {
    assert.equal(scoreItem({ ...base, why }, NOW).score, 25, why[0]);
  }
  const two = scoreItem({ ...base, why: ["execution: a [x1]", "impact: b [x2]", "impact: c [x3]"] }, NOW);
  assert.deepEqual(two.parts.slice(1).map((p) => p.points), [20, 8]);
});

test("ranking keeps every item, is stable, puts SIMULATED after real, and never edits its input", () => {
  const real = read("real-low", { title: "Zorp daemon spawned an unusual child" });
  const sim = read("sim-critical", { title: "ransomware note found" }, { simulated: true });
  const twin = { ...real, id: "twin" }, newer = { ...real, id: "newer", received_at: NOW };
  const input = [sim, real, twin, newer];
  const copy = structuredClone(input);
  const r = rankForAttention(input, NOW);
  assert.deepEqual(r.map((x) => x.item.id), ["newer", "real-low", "twin", "sim-critical"]);
  assert.deepEqual(r.map((x) => x.focus), [true, false, false, false], "a simulated sample is never marked to do first");
  assert.deepEqual(input, copy);
  assert.ok(r.every((x) => input.includes(x.item)));
  assert.deepEqual(rankForAttention([], NOW), []);
  assert.equal(rankForAttention(Array.from({ length: 11 }, () => real), NOW).filter((x) => x.focus).length, 3);
});
