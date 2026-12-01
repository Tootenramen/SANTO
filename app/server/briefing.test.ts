// APP-8: the watch briefing needs no workflow, says what it did not read, and changes nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { watchBriefing, BRIEFING_LISTED } from "./briefing.ts";
import { makeApp, startAdmin } from "../tests/helpers.ts";

const ENCODED = { title: "Office spawned a shell", process: { parent: "winword.exe", name: "powershell.exe", command_line: "powershell.exe -nop -w hidden -enc SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoAZQBjAHQA" } };
const ROUTINE = { message: "scheduled backup completed successfully", status: "ok" };
const ODD = { title: "widget moved *now* [click](http://x.example)", widget: "blue" };

function setup() {
  const app = makeApp();
  const hook = app.createHook({ name: "edr", auth: "none" });
  const send = (body: unknown) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "test", source: "test" }).event_id;
  const brief = (o: { hours?: number; newBytes?: number; now?: number } = {}) => watchBriefing(app.db, (id) => app.ingress.scopeOf(id), { now: Date.now() + 1000, ...o });
  return { app, send, brief };
}

test("the briefing puts the attack first, keeps what the rules cannot call, and leaves routine out of the list", () => {
  const { app, send, brief } = setup();
  assert.match(brief().markdown, /Nothing came in\./);
  const odd = send(ODD), attack = send(ENCODED);
  send(ROUTINE);
  const rows = () => ["runs", "cases", "approvals", "audit", "run_costs"].map((t) => (app.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n);
  const before = rows();
  const b = brief();
  assert.deepEqual([b.received, b.read, b.not_read, b.without_a_workflow], [3, 3, 0, 3]);
  assert.equal(b.by_verdict.benign, 1);
  assert.deepEqual(b.needs_you.map((i) => i.event_id), [attack, odd]);
  assert.equal(b.needs_you[1]!.verdict, "unknown");
  assert.equal(b.needs_you[0]!.hook, "edr");
  assert.ok(b.markdown.includes("widget moved \\*now\\* \\[click\\]"), "event text cannot make a link or emphasis in the briefing");
  assert.match(b.markdown, /no model, nothing left this machine, nothing was changed or closed/);
  assert.deepEqual(rows(), before, "a briefing writes nothing");
});

test("a resolved case leaves the list; an open one is named on its line", () => {
  const { app, send, brief } = setup();
  const id = send(ENCODED);
  const cid = app.cases.create({ title: "x", severity: "high", event_id: id });
  assert.equal(brief().needs_you[0]!.case_id, cid);
  app.cases.setStatus(cid, "resolved", "ana", "handled");
  const b = brief();
  assert.deepEqual([b.needs_you.length, b.needs_you_total, b.by_verdict.malicious + b.by_verdict.suspicious], [0, 0, 1]);
});

test("work per call is bounded: what was not reached is counted and said, and the next call reads on", () => {
  const { send, brief } = setup();
  const oldest = send(ENCODED);
  for (let i = 0; i < 5; i++) send({ ...ROUTINE, n: i, pad: "x".repeat(1000) });
  const first = brief({ newBytes: 2500 });
  assert.equal(first.received, 6);
  assert.ok(first.read >= 1 && first.read < 6, String(first.read));
  assert.equal(first.not_read, 6 - first.read);
  assert.match(first.markdown, /event\(s\) are not in this briefing yet/);
  let last = first;
  for (let i = 0; i < 6 && last.not_read; i++) last = brief({ newBytes: 2500 });
  assert.equal(last.not_read, 0);
  assert.deepEqual(last.needs_you.map((i) => i.event_id), [oldest], "the old attack is reached");
});

test("an event bigger than the whole budget is still read, one per call", () => {
  const { send, brief } = setup();
  send({ ...ENCODED, pad: "y".repeat(5000) });
  send({ ...ENCODED, pad: "z".repeat(5000) });
  assert.equal(brief({ newBytes: 100 }).read, 1);
  assert.equal(brief({ newBytes: 100 }).read, 2);
});

test("the window and the list are bounded, and simulated events are labelled", () => {
  const { send, brief } = setup();
  for (let i = 0; i < BRIEFING_LISTED + 3; i++) send({ ...ENCODED, title: `Office spawned a shell ${i}`, simulated: true });
  const b = brief();
  assert.deepEqual([b.needs_you.length, b.needs_you_total], [BRIEFING_LISTED, BRIEFING_LISTED + 3]);
  assert.match(b.markdown, /\(SIMULATED\) Office spawned a shell \d+ \[/);
  assert.match(b.markdown, /and 3 more/);
  assert.equal(brief({ now: Date.now() + 48 * 3_600_000 }).received, 0, "outside the default 24 h");
  assert.equal(brief({ now: Date.now() + 48 * 3_600_000, hours: 72 }).received, BRIEFING_LISTED + 3);
  assert.equal(brief({ hours: Number.NaN }).received, BRIEFING_LISTED + 3, "a bad value means the default");
});

test("GET /api/briefing serves it to a signed-in reader and refuses anyone else", async () => {
  const { app, send } = setup();
  send(ENCODED);
  const adm = await startAdmin(app, "t0ken");
  try {
    assert.equal((await fetch(`${adm.url}/api/briefing`)).status, 401);
    const r = await fetch(`${adm.url}/api/briefing?hours=2`, { headers: { authorization: "Bearer t0ken" } });
    assert.equal(r.status, 200);
    const j = await r.json() as { received: number; needs_you: unknown[]; since: number; until: number };
    assert.deepEqual([j.received, j.needs_you.length, j.until - j.since], [1, 1, 2 * 3_600_000]);
  } finally { await adm.close(); }
});

test("a noisy alert takes one row, so it cannot push another off the list; a case on one leaves the rest listed", () => {
  const { app, send, brief } = setup();
  const quiet = send(ODD);
  const noisy: string[] = [];
  for (let i = 0; i < BRIEFING_LISTED + 15; i++) noisy.push(send({ ...ENCODED, n: i }));
  const b = brief();
  assert.deepEqual([b.needs_you_total, b.needs_you_events, b.needs_you.length], [2, BRIEFING_LISTED + 16, 2]);
  const [loud, other] = b.needs_you;
  assert.equal(loud!.event_id, noisy.at(-1), "the row opens the newest one");
  assert.equal(loud!.alike, noisy.length - 1);
  assert.equal(loud!.alike_ids.length, 10);
  assert.ok(loud!.alike_ids.every((id) => noisy.includes(id) && id !== loud!.event_id));
  assert.equal(other!.event_id, quiet);
  assert.match(b.markdown, new RegExp(`\\(and ${noisy.length - 1} alike\\)`));
  const cid = app.cases.create({ title: "x", severity: "high", event_id: loud!.event_id });
  app.cases.setStatus(cid, "resolved", "ana", "handled");
  const after = brief();
  assert.deepEqual([after.needs_you_total, after.needs_you_events, after.needs_you[0]!.alike], [2, BRIEFING_LISTED + 15, noisy.length - 2]);
});

test("the same title from another hook, or with a different reading, is its own row", () => {
  const { app, send, brief } = setup();
  send(ENCODED);
  send({ title: ENCODED.title, widget: "blue" });
  const second = app.createHook({ name: "other", auth: "none" });
  app.ingress.ingest(app.ingress.hook(second.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(ENCODED)), authReason: "test", source: "test" });
  assert.deepEqual([brief().needs_you_total, brief().needs_you_events], [3, 3]);
});

test("no lookup the briefing makes by event or by time reads a whole table (it runs on the listener's event loop)", () => {
  const { app, send } = setup();
  send(ENCODED);
  const asked: string[] = [];
  const spy = new Proxy(app.db, { get(t, k) { if (k !== "prepare") return Reflect.get(t, k); return (sql: string) => { asked.push(sql); return t.prepare(sql); }; } });
  watchBriefing(spy, (id) => app.ingress.scopeOf(id), { now: Date.now() + 1000 });
  const keyed = asked.filter((q) => /WHERE (e\.)?(event_id|received_at|id) /.test(q));
  assert.ok(keyed.length >= 5, "control: the lookups were seen: " + keyed.length);
  for (const q of keyed) {
    const plan = app.db.prepare(`EXPLAIN QUERY PLAN ${q}`).all(...(q.match(/\?/g) ?? []).map(() => 0)).map((r) => String((r as { detail: string }).detail));
    assert.deepEqual(plan.filter((d) => /^SCAN (e|events|runs|cases)\b/.test(d) && !/USING (COVERING )?INDEX/.test(d)), [], `${q} -> ${plan.join("; ")}`);
  }
});

test("do first: the highest scores with their reasons, even a row the list cut; the list itself keeps its order", () => {
  const { send, brief } = setup();
  const attack = send(ENCODED);
  for (let i = 0; i < 3; i++) send({ title: `odd thing ${i}`, widget: "blue" });
  const b = brief({ newBytes: 50_000_000 });
  assert.equal(b.needs_you_total, 4);
  assert.deepEqual(b.do_first.map((i) => i.event_id), [attack], "a fifth of four rows, at least one");
  const first = b.do_first[0]!;
  assert.equal(first.score, first.parts.reduce((s, p) => s + p.points, 0));
  assert.match(b.markdown, /Do first:\n- (MALICIOUS|SUSPICIOUS) \/ [a-z]+: Office spawned a shell .*: score \d+ \(the rules read it as /);
  assert.ok(b.markdown.indexOf("Do first:") < b.markdown.indexOf("Needs a person first:"));
  assert.deepEqual(b.needs_you.slice(1).map((i) => i.title), ["odd thing 2", "odd thing 1", "odd thing 0"]);
  for (let i = 3; i < 40; i++) send({ title: `odd thing ${i}`, widget: "blue" });
  const many = brief({ newBytes: 50_000_000 });
  assert.equal(many.do_first.length, 5, "capped");
  assert.equal(many.do_first[0]!.event_id, attack);
  send({ ...ENCODED, simulated: true, title: "sample" });
  assert.ok(brief({ newBytes: 50_000_000 }).do_first.every((i) => !i.simulated));
});

test("a schedule's own tick needs a person only for what came of it", () => {
  const { app, brief } = setup();
  const db = app.db;
  const tick = (n: number) => {
    const body = Buffer.from(JSON.stringify({ schedule: "0 * * * *", fire_at: n, fired_at: n, missed: 0 }));
    return app.ingress.store({ id: "schedule", name: "schedule", auth: "none", secret_sealed: null, enabled: 1, rate_per_min: 1, max_body: 4096, idempotency_path: null, shape_json: "{}" },
      { method: "SCHEDULE", contentType: "application/json", query: {}, headers: { "idempotency-key": `wf@${n}` }, body, authReason: "schedule", source: "schedule" }).event_id;
  };
  const run = (id: string, event: string, status: string) => db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,cursor,ctx_json,created_at) VALUES(?,?,?,?,?,?,?,?)").run(id, "wf", 1, event, status, 0, "{}", Date.now());
  const fine = tick(1), busy = tick(2), waits = tick(3), broke = tick(4), rerun = tick(5), cased = tick(6), done = tick(7);
  run("run_fine", fine, "succeeded"); run("run_busy", busy, "running"); run("run_waits", waits, "waiting_approval"); run("run_broke", broke, "failed");
  run("run_old", rerun, "failed"); run("run_new", rerun, "succeeded");
  db.prepare("INSERT INTO dead_letters(run_id,error,created_at,requeued_run) VALUES(?,?,?,?)").run("run_old", "x", Date.now(), "run_new");
  db.prepare("INSERT INTO dead_letters(run_id,error,created_at) VALUES(?,?,?)").run("run_broke", "x", Date.now());
  app.cases.create({ title: "found by the poll", severity: "high", event_id: cased });
  app.cases.setStatus(app.cases.create({ title: "dealt with", severity: "high", event_id: done }), "resolved", "ana", "handled");
  const b = brief();
  const listed = b.needs_you.flatMap((i) => [i.event_id, ...i.alike_ids]).sort();
  assert.deepEqual(listed, [waits, broke, cased].sort());
  assert.deepEqual([b.read, b.quiet_ticks, b.needs_you_events], [7, 3, 3]);
  assert.match(b.markdown, /3 schedule tick\(s\) left nothing for a person/);
  assert.ok(!b.needs_you.some((i) => i.event_id === done), "a resolved case still leaves the list");
  // A run that ended well but made a call its reply did not confirm is something to check.
  db.prepare("UPDATE runs SET unconfirmed=1 WHERE id=?").run("run_fine");
  const again = brief();
  assert.deepEqual(again.needs_you.flatMap((i) => [i.event_id, ...i.alike_ids]).sort(), [fine, waits, broke, cased].sort());
  assert.equal(again.quiet_ticks, 2);
});

test("an event from a real webhook named schedule is judged like any other", () => {
  const { app, brief } = setup();
  const hook = app.createHook({ name: "schedule", auth: "none" });
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(ODD)), authReason: "test", source: "schedule" }).event_id;
  assert.deepEqual([brief().needs_you.map((i) => i.event_id), brief().quiet_ticks], [[id], 0]);
});
