// A run with a call its reply did not confirm usually reads "succeeded": the list, Home and ANA have to say so. The rows
// read here are what the real admin API answers after real runs against a stand-in service.
//   node --disable-warning=ExperimentalWarning --test web/unsure_runs.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, listen, startAdmin } from "../tests/helpers.ts";

const read = (f: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", f), "utf8").replace(/\r\n/g, "\n");
const cut = (src: string, from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
type Run = { id: string; workflow_id: string; status: string; unconfirmed: boolean; created_at: number; finished_at: number | null };
type Node = { text: string };
const h = (_tag: string, _attrs: unknown, ...kids: unknown[]): Node => ({ text: kids.flat(9).map((k) => (k && typeof k === "object" ? (k as Node).text : k ?? "")).join(" ") });
const ui = vm.runInNewContext(`${read("62_unsure.js")}
${cut(read("60_runs.js"), "const RUN_FILTERS", "ROUTES.runs")}
${cut(read("90_ana.js"), "function anaUnsure", "// One step in ANA's words")}
${cut(read("90_ana.js"), "const anaRanLine", "function anaEvent")}
${cut(read("88_insight.js"), "function actionState", "function outputsBlock")};({ unsureNotice, recentUnsure, unsureEvents, runsQuery, anaUnsure, anaRanLine, actionState, RUN_FILTERS, UNSURE_DAYS })`, {
  h, icon: () => null, notLoaded: (what: string) => ({ text: what + " could not be loaded" }), ago: () => "1m ago", wfName: (id: string) => "wf " + id, store: { set() {} }, plural: (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`, Date,
}) as {
  unsureEvents(runs: Run[] | null): Set<string>; unsureNotice(runs: Run[] | null): Node | null; recentUnsure(runs: Run[], now: number): Run[]; runsQuery(f: string): string; anaUnsure(runs: Run[]): string[]; anaRanLine(r: Run): string; actionState(runs: Run[]): { state: string; text: string }; RUN_FILTERS: string[][]; UNSURE_DAYS: number;
};
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

test("the filter asks the server for marked runs of any status; the Home note and ANA read the same rows", async () => {
  const mock = await listen((req, res) => {
    let sent = "";
    req.on("data", (c) => (sent += c));
    req.on("end", () => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ done: (JSON.parse(sent) as { host: string }).host === "ok" })); });
  });
  const dir = mkdtempSync(join(tmpdir(), "santo-ui-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    note: { input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" } } }, http: { method: "POST", url: `${mock.url}/note`, body: { host: "{{ input.host }}" } }, accepted_when: "output.body.done == true" },
  } }));
  const app = makeApp({ packsDir: dir });
  const admin = await startAdmin(app, "tok");
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "one", type: "action", action: "t.note", input: { host: "{{ event.body.host }}" } }] }).errors, []);
    const send = async (host: string) => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ host })), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      return run;
    };
    const doubtful = await send("no"), fine = await send("ok");
    const get = async (path: string) => (await (await fetch(`${admin.url}${path}`, { headers: { authorization: "Bearer tok" } })).json()) as Run[];
    assert.ok(ui.RUN_FILTERS.some(([v, label]) => v === "unconfirmed" && label === "Not confirmed"));
    assert.deepEqual((await get(ui.runsQuery("unconfirmed"))).map((r) => r.id), [doubtful]);
    assert.deepEqual((await get(ui.runsQuery("succeeded"))).map((r) => r.id).sort(), [doubtful, fine].sort(), "any other filter is a status");
    assert.deepEqual((await get(ui.runsQuery(""))).length, 2);
    const all = await get("/api/runs");
    assert.deepEqual(plain(ui.anaUnsure(all)), ["In 1 of those, whatever the status says, a reply did not confirm a change. See Runs, Not confirmed, and check in the other system."]);
    assert.deepEqual(plain(ui.anaUnsure(all.filter((r) => r.id === fine))), []);
    // the event's own view: the drawer's "Action" line and ANA's account of it
    const eventOf = (run: string) => (app.db.prepare("SELECT event_id FROM runs WHERE id=?").get(run) as { event_id: string }).event_id;
    const eventRuns = async (run: string) => ((await get("/api/events/" + eventOf(run))) as unknown as { runs: Run[] }).runs;
    const bad = await eventRuns(doubtful), good = await eventRuns(fine);
    assert.deepEqual(plain(ui.actionState(bad)), { state: "check", text: "1 run started. In 1 run, a reply did not confirm a change: check in the other system whether it happened." });
    assert.equal(ui.actionState(good).state, "ran");
    assert.match(ui.actionState([...bad, { ...good[0]!, status: "waiting_approval" }]).text, /waiting for a person to approve before acting. In 1 run, a reply did not confirm/, "a decision waiting does not hide it");
    assert.equal(ui.anaRanLine(bad[0]!), "The automation “wf w” ran on it: succeeded. A reply in that run did not confirm a change: check in the other system.");
    assert.equal(ui.anaRanLine(good[0]!), "The automation “wf w” ran on it: succeeded.");
    // a briefing row is about an event: the marked runs name theirs
    assert.deepEqual([...ui.unsureEvents(await get("/api/runs?unconfirmed=1&limit=500"))], [eventOf(doubtful)]);
    assert.equal(ui.unsureEvents(null).size, 0, "not read marks nothing");
    assert.equal(ui.unsureEvents(all).has(eventOf(fine)), false);
    const note = ui.unsureNotice(await get("/api/runs?unconfirmed=1&limit=500"))!.text;
    assert.match(note, /1 run with a change that was not confirmed/);
    assert.match(note, /It may or may not have happened, so check in the other system\./);
    assert.match(note, /wf w, succeeded, 1m ago/);
    assert.equal(ui.unsureNotice(all.filter((r) => r.id === fine)), null);
  } finally { await admin.close(); await mock.close(); }
});

test("what could not be read is said; old finished runs leave the note and unfinished ones stay; a full answer says there may be more", () => {
  const now = Date.now(), old = (ui.UNSURE_DAYS + 1) * 86_400_000;
  const run = (id: string, over: Partial<Run> = {}): Run => ({ id, workflow_id: id, status: "succeeded", unconfirmed: true, created_at: now - 1000, finished_at: now - 1000, ...over });
  assert.match(ui.unsureNotice(null)!.text, /Whether a change went unconfirmed could not be loaded/);
  assert.deepEqual(plain(ui.recentUnsure([run("a"), run("gone", { created_at: now - old, finished_at: now - old }), run("open", { status: "waiting_approval", created_at: now - old, finished_at: null }), run("late", { created_at: now - old }), run("clean", { unconfirmed: false })], now).map((r) => r.id)), ["a", "open", "late"]);
  assert.equal(ui.unsureNotice([run("gone", { created_at: now - old, finished_at: now - old })]), null);
  const many = ui.unsureNotice([1, 2, 3, 4, 5].map((i) => run("r" + i)))!.text;
  assert.match(many, /2 more under Runs, Not confirmed/);
  assert.doesNotMatch(many, /there may be more/);
  assert.match(ui.unsureNotice(Array.from({ length: 500 }, (_, i) => run("f" + i)))!.text, /Only the 500 newest marked runs are looked at, so there may be more\./);
});
