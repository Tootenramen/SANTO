// Every audit row reaches the console. A busy hook writes many a second, so what the console does about them has a pace:
// the counts are not asked for once per row, and the page is still redrawn while rows keep coming.
//   node --disable-warning=ExperimentalWarning --test web/live_pace.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "10_shell.js"), "utf8").replace(/\r\n/g, "\n");
const cut = (from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };

/** The console's own ingest() on a clock the test moves. `readMs` is how long one read of the counts takes. */
function consoleOnAClock(readMs: number, drawMs = 0) {
  let now = 1000, ids = 0;
  const timers = new Map<number, { at: number; fn: () => unknown }>();
  const reads: number[] = [], draws: number[] = [];
  let open = 0, mostOpen = 0, drawing = 0, mostDrawing = 0, finished = 0;
  const setT = (fn: () => unknown, ms = 0) => { timers.set(++ids, { at: now + ms, fn }); return ids; };
  const S = { token: "t" as string | null, lastSeq: 0, feed: [] as unknown[], route: { name: "home", arg: "" } };
  const api = vm.runInNewContext(`let liveTimer = null, liveBusy = false, softTimer = null, streamCtl = null, streamUp = false, streamRetry = null;
${cut("const liveSubs", "const NOTABLE")}
const NOTABLE = {};
${cut("function ingest", "async function pollLive")};({ ingest })`, {
    S,
    ROUTES: { home: { live: true } }, overlayStack: [], toast() {}, describe: () => ({ text: "" }), quietNow: () => false,
    // a newer render discards an older one that has not finished (00_core.js), so two at once would show only the last
    render: () => { draws.push(now); mostDrawing = Math.max(mostDrawing, ++drawing); return new Promise<void>((done) => setT(() => { drawing--; finished++; done(); }, drawMs)); },
    refreshCounts: () => { reads.push(now); mostOpen = Math.max(mostOpen, ++open); return new Promise<void>((done) => setT(() => { open--; done(); }, readMs)); },
    setTimeout: setT, clearTimeout: (id: number) => { timers.delete(id); }, Date: { now: () => now },
  }) as { ingest(rows: unknown[]): void };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      for (let i = 0; i < 5; i++) await Promise.resolve();
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      timers.delete(next[0]); now = Math.max(now, next[1].at); next[1].fn();
    }
    now = end;
  };
  let seq = 0;
  const row = (action = "run.succeeded") => api.ingest([{ seq: ++seq, action, data: {} }]);
  const signOut = () => { S.token = null; };
  return { signOut, row, advance, reads, draws, mostOpen: () => mostOpen, mostDrawing: () => mostDrawing, finished: () => finished, time: () => now };
}

test("one row is read and drawn as soon as before", async () => {
  const c = consoleOnAClock(20), start = c.time();
  c.row();
  await c.advance(5000);
  assert.deepEqual(c.reads.map((t) => t - start), [0]);
  assert.deepEqual(c.draws.map((t) => t - start), [400]);
});

test("rows ten times a second for ten seconds: the counts are read about once a second and the page keeps being redrawn", async () => {
  const c = consoleOnAClock(20), start = c.time();
  for (let i = 0; i < 100; i++) { c.row(); await c.advance(100); }
  assert.ok(c.reads.length >= 9 && c.reads.length <= 11, `reads: ${c.reads.length}`);
  const during = c.draws.filter((t) => t <= start + 10_000);
  assert.ok(during.length >= 4 && during.length <= 6, `draws while rows kept coming: ${during.length}`);
  assert.ok(Math.max(...during.map((t, i) => t - (during[i - 1] ?? start))) <= 2000);
});

test("a read slower than the pace is not stacked, and a row that arrives during it is read afterwards", async () => {
  const c = consoleOnAClock(3000), start = c.time();
  c.row();
  await c.advance(500);
  c.row(); c.row();
  await c.advance(10_000);
  assert.equal(c.mostOpen(), 1);
  assert.deepEqual(c.reads.map((t) => t - start), [0, 3000]);
});

test("a page slower to build than the longest wait is never started twice at once, so it does get shown", async () => {
  const c = consoleOnAClock(20, 3000);
  for (let i = 0; i < 100; i++) { c.row(); await c.advance(100); }
  assert.equal(c.mostDrawing(), 1);
  assert.ok(c.finished() >= 2, `finished: ${c.finished()}`);
  const during = c.finished();
  await c.advance(10_000);
  assert.ok(c.finished() > during, "the rows that arrived during the last build are drawn after it");
});

test("a read or a build that never answers does not stop live updates for good", async () => {
  const forever = 10 * 60_000, c = consoleOnAClock(forever, forever);
  for (let i = 0; i < 90; i++) { c.row(); await c.advance(1000); }
  assert.ok(c.reads.length >= 2 && c.reads.length <= 4, `reads: ${c.reads.length}`);
  assert.ok(c.draws.length >= 2 && c.draws.length <= 4, `draws: ${c.draws.length}`);
});

test("a read that was waiting its turn is not sent after signing out", async () => {
  const c = consoleOnAClock(20);
  c.row();
  await c.advance(100);
  c.row();
  c.signOut(); // a request without a token is answered 401, which would replace what the sign-in screen says
  await c.advance(5000);
  assert.equal(c.reads.length, 1);
});

test("a row that changes no count asks for none, and is still drawn", async () => {
  const c = consoleOnAClock(20);
  c.row("case.created");
  await c.advance(5000);
  assert.equal(c.reads.length, 0);
  assert.equal(c.draws.length, 1);
});
