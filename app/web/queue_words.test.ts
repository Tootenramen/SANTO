// What the console says about a waiting queue.
//   node --disable-warning=ExperimentalWarning --test web/queue_words.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "60_runs.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function queueWait"), to = src.indexOf("const parseJ");
type Q = { saturated: boolean; queued: number; active: number; oldest_queued_ms?: number | null };
type Node = { text: string } | null;
const ui = vm.runInNewContext(`${src.slice(from, to)};({ queueWait, queueWarning })`, {
  plural: (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`,
  icon: () => "",
  h: (tag: string, _attrs: unknown, ...kids: unknown[]) => ({ text: kids.map((k) => (typeof k === "string" ? k : (k as { text?: string })?.text ?? "")).join("") }),
}) as { queueWait(ms: unknown): string; queueWarning(q: Q | null): Node };

test("the oldest wait is said as a span, as of when it was read; no number means nothing is said", () => {
  for (const [ms, span] of [[0, "less than a minute"], [59_999, "less than a minute"], [60_000, "1 minute"], [119 * 60_000, "119 minutes"], [120 * 60_000, "2 hours"], [47 * 3_600_000, "47 hours"], [48 * 3_600_000, "2 days"]] as const)
    assert.equal(ui.queueWait(ms), ` When this was read, the one next in line had been in the queue for ${span}.`);
  for (const none of [null, undefined, "5000", -1, NaN]) assert.equal(ui.queueWait(none), "");
});

test("a waiting queue and a full one both carry it; an empty queue says nothing", () => {
  assert.match(ui.queueWarning({ saturated: false, queued: 7, active: 4, oldest_queued_ms: 720_000 })!.text, /^7 runs waiting for a free slot; 4 running now\. When this was read, .*12 minutes\.$/);
  assert.match(ui.queueWarning({ saturated: true, queued: 1000, active: 4, oldest_queued_ms: 3 * 3_600_000 })!.text, /loses that event\. When this was read, .*3 hours\.$/);
  assert.equal(ui.queueWarning({ saturated: false, queued: 7, active: 4 })!.text, "7 runs waiting for a free slot; 4 running now.");
  assert.equal(ui.queueWarning({ saturated: false, queued: 0, active: 0, oldest_queued_ms: null }), null);
});
