// The line under Home's greeting. It may only say nothing needs a person when everything that came in was read.
//   node --disable-warning=ExperimentalWarning --test web/home_headline.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "20_home.js"), "utf8").replace(/\r\n/g, "\n");
const from = src.indexOf("function homeHeadline"), to = src.indexOf("// CECELIA's picks lead");
const homeHeadline = vm.runInNewContext(`${src.slice(from, to)}\nhomeHeadline`, { plural: (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}` }) as (o: Record<string, unknown>) => string;
const quiet = { received: 3, read: 3, not_read: 0, needs_you_total: 0, needs_you_events: 0 };
const base = { countsFailed: false, pending: 0, events: 3, brief: quiet };

test("events that need a person are counted, with or without a decision waiting", () => {
  const brief = { ...quiet, needs_you_total: 2, needs_you_events: 19 };
  assert.equal(homeHeadline({ ...base, brief }), "19 events from the last 24 hours need a person.");
  assert.equal(homeHeadline({ ...base, pending: 1, brief }), "1 decision waiting on you. 19 events from the last 24 hours need a person.");
  assert.match(homeHeadline({ ...base, brief: { ...quiet, needs_you_total: 1, needs_you_events: 1 } }), /^1 event .* needs a person\.$/);
});

test("all quiet is said only when everything was read, and never as proof", () => {
  assert.match(homeHeadline(base), /Nothing from the last 24 hours needs a person.*not proof/);
  const part = homeHeadline({ ...base, brief: { ...quiet, not_read: 40 } });
  assert.match(part, /among the events read so far\. 40 events have not been read/);
  assert.doesNotMatch(part, /Nothing from the last 24 hours/);
});

test("a briefing or an approval count that failed is said, not read as quiet", () => {
  const down = homeHeadline({ ...base, brief: null });
  assert.match(down, /could not be loaded.*not known/);
  assert.doesNotMatch(down, /Nothing/);
  assert.match(homeHeadline({ ...base, countsFailed: true }), /could not be checked/);
});

test("with no event yet it invites a first one; old events outside the range are said to be absent", () => {
  assert.match(homeHeadline({ ...base, events: 0, brief: null }), /connect your first tool/);
  assert.equal(homeHeadline({ ...base, brief: { ...quiet, received: 0, read: 0 } }), "No event arrived in the last 24 hours.");
});

test("CECELIA's picks lead Home and the briefing's order fills the rest, with no row twice and none hidden", () => {
  const homeRows = vm.runInNewContext(`const HOME_BRIEF_ROWS = 3;\n${src.slice(src.indexOf("function homeRows"), src.indexOf("// The top of the Briefing"))}\nhomeRows`) as (b: unknown) => { event_id: string }[];
  const rows = (...ids: string[]) => ids.map((event_id) => ({ event_id }));
  const ids = (b: unknown) => homeRows(b).map((r) => r.event_id).join();
  assert.equal(ids({ needs_you: rows("a", "b", "c", "d"), do_first: rows("c") }), "c,a,b");
  assert.equal(ids({ needs_you: rows("a", "b"), do_first: rows("cut") }), "cut,a,b");
  assert.equal(ids({ needs_you: rows("a"), do_first: [] }), "a");
  assert.equal(ids({ needs_you: rows("a", "b", "c", "d") }), "a,b,c");
});
