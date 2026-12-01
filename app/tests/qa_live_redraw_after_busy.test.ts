// A row that arrives while a live redraw is still building must be drawn after it, even when no other row ever follows:
// the page being built may have read its data before that row. web/live_pace.test.ts only counts builds that finish
// later, which the build already in progress satisfies by itself.
//   node --disable-warning=ExperimentalWarning --test tests/qa_live_redraw_after_busy.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

const src = readFileSync(join(import.meta.dirname, "..", "web", "src", "10_shell.js"), "utf8").replace(/\r\n/g, "\n");
const cut = (from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };

test("one row during a build starts one more build when that one ends", async () => {
  let now = 1000, ids = 0;
  const timers = new Map<number, { at: number; fn: () => unknown }>();
  const builds: { start: number; done: () => void }[] = [];
  const setT = (fn: () => unknown, ms = 0) => { timers.set(++ids, { at: now + ms, fn }); return ids; };
  const { ingest } = vm.runInNewContext(`let liveTimer = null, liveBusy = false, softTimer = null, streamCtl = null, streamUp = false, streamRetry = null;
${cut("const liveSubs", "const NOTABLE")}
const NOTABLE = {};
${cut("function ingest", "async function pollLive")};({ ingest })`, {
    S: { token: "t", lastSeq: 0, feed: [], route: { name: "home", arg: "" } },
    ROUTES: { home: { live: true } }, overlayStack: [], toast() {}, describe: () => ({ text: "" }), quietNow: () => false,
    render: () => new Promise<void>((done) => { builds.push({ start: now, done }); }),
    refreshCounts: () => Promise.resolve(),
    setTimeout: setT, clearTimeout: (id: number) => { timers.delete(id); }, Date: { now: () => now },
  }) as { ingest(rows: unknown[]): void };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      for (let i = 0; i < 10; i++) await Promise.resolve();
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      timers.delete(next[0]); now = Math.max(now, next[1].at); next[1].fn();
    }
    now = end;
  };
  ingest([{ seq: 1, action: "case.created", data: {} }]);
  await advance(500);
  assert.equal(builds.length, 1, "the first row is being drawn");
  ingest([{ seq: 2, action: "case.created", data: {} }]);
  await advance(2000);
  assert.equal(builds.length, 1, "nothing is started over the unfinished build");
  builds[0]!.done();
  await advance(2000);
  assert.equal(builds.length, 2, "the row that arrived during the build is drawn");
  builds[1]!.done();
  await advance(60_000);
  assert.equal(builds.length, 2, "and nothing more is drawn without a new row");
});
