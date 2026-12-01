// What the explanation, the case brief and the investigation report say when a run's record is not the usual one: an
// agent step that failed or was skipped (no result kept), a record past the size limit, one cut to fit, and a run a person
// recorded that they checked. Real engine for the failed, skipped and checked cases; the two size cases write the stored
// text the engine writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen, tmp } from "../../tests/helpers.ts";
import { caseBrief, type Brief } from "./brief.ts";
import { explainRun, explainRunFromDb } from "./explain.ts";
import { investigationReport } from "./investigation.ts";
import { runAgent, type AgentResult } from "./agent.ts";
import { OfflineProvider } from "./provider.ts";
import { EVAL_TOOLS } from "./eval.ts";

type App = ReturnType<typeof makeApp>;
const send = async (app: App, hook: string) => {
  const run = app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"alert":"x"}'), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  return run;
};
const briefOf = (app: App, run: string): Brief => {
  const b = caseBrief(app.db, app.cases.create({ title: "T", severity: "high", run_id: run }), Date.now());
  assert.ok(!("error" in b));
  return b;
};
const record = (app: App, run: string, step: string) => (app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id=?").get(run, step) as { output_json: string }).output_json;

test("a failed agent step: the brief gives the reason and the report says there is none", async () => {
  const app = makeApp({ dbPath: ":memory:", ai: { name: "fake", complete: async () => ({ text: '{"severity":"low"}', model: "fake", input_tokens: 1, output_tokens: 1 }) } } as never);
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "triage", type: "ai", instruction: "triage" },
      { id: "look", type: "agent", goal: "Investigate.", input: "{{ steps.triage.output }}", tools: [{ builtin: "santo.related_events" }] },
    ] }).errors, []);
    const run = await send(app, hook.id);
    assert.equal(record(app, run, "look"), "null", "the engine keeps no result for a failed step");
    const b = briefOf(app, run);
    assert.deepEqual(b.ai.map((a) => a.conclusion), ["no conclusion (step \"look\" failed: tainted\\_input\\_requires\\_approval: add an approval step after the AI step)"]);
    assert.ok(b.open_questions.includes(`the investigation on run ${run} did not conclude`), b.open_questions.join(" | "));
    const r = investigationReport(JSON.parse(record(app, run, "look")));
    assert.deepEqual([r.headline, r.decision, r.verdict, r.usage.model_calls], ["NO REPORT: this step kept no result", "escalated", "none", 0]);
  } finally { app.db.close(); }
});

test("a skipped agent step is not an investigation", async () => {
  const app = makeApp({ dbPath: ":memory:" });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "look", type: "agent", when: "event.body.alert == 'other'", goal: "Investigate.", tools: [{ builtin: "santo.related_events" }] },
    ] }).errors, []);
    const run = await send(app, hook.id);
    assert.deepEqual(app.db.prepare("SELECT status, output_json FROM run_steps WHERE run_id=?").all(run).map((r) => ({ ...r })), [{ status: "skipped", output_json: "null" }]);
    const b = briefOf(app, run);
    assert.deepEqual(b.ai, []);
    assert.deepEqual(b.open_questions.filter((q) => q.includes("investigation")), []);
    assert.ok(b.markdown.includes("- no AI investigation on this case"));
  } finally { app.db.close(); }
});

test("a record too large to keep is never said to have reached no conclusion", async () => {
  const kept = JSON.stringify({ truncated: true, bytes: 300_000, requests: [] });
  const app = makeApp({ dbPath: ":memory:" });
  try {
    app.db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,ctx_json,created_at) VALUES('run_big','w',1,'evt_1','succeeded','{}',1)").run();
    app.db.prepare("INSERT INTO run_steps(run_id,idx,step_id,type,status,output_json) VALUES('run_big',0,'look','agent','succeeded',?)").run(kept);
    const b = briefOf(app, "run_big");
    assert.deepEqual(b.ai.map((a) => a.conclusion), ["not available: the record of step \"look\" was too large to keep"]);
    assert.deepEqual(b.open_questions.filter((q) => q.includes("investigation")), ["the investigation record on run run_big was too large to keep, so this brief cannot say what it concluded"]);
    const r = investigationReport(JSON.parse(kept));
    assert.equal(r.headline, "NO REPORT: the record of this step was too large to keep");
    assert.match(r.markdown, /what the investigation concluded is not in the record/);
    const why = explainRun({ run: { id: "run_big", status: "succeeded", error: null, cursor: 1 }, wf: { id: "w", trigger: { hook: "*" }, steps: [{ id: "look", type: "agent" }] },
      steps: [{ idx: 0, step_id: "look", type: "agent", status: "succeeded", error: null, output_json: kept }] });
    assert.equal(why.lines[0]!.text, "Ran \"look\" (agent) (its record was too large to keep, so its conclusion is not here).");
  } finally { app.db.close(); }
});

test("a record cut to fit says so in the report", async () => {
  const whole = await runAgent({ provider: new OfflineProvider(), goal: "investigate", context: { title: "Ransomware behavior detected" }, tools: EVAL_TOOLS, salt: "s", exec: async () => ({ reputation: "unknown" }) });
  const cut: AgentResult & { record_cut: string } = { ...whole, transcript: [], record_cut: "too large to keep whole: the model's raw replies were left out, so this step cannot be replayed" };
  assert.ok(investigationReport(cut).markdown.includes("\nRecord: too large to keep whole: the model's raw replies were left out, so this step cannot be replayed.\n"));
  assert.ok(!investigationReport(whole).markdown.includes("Record:"));
});

const CALL = JSON.stringify({ action: "edr.isolate", pack_sha256: "x", confirmed: false });
function unsureRunRows(app: App, id: string, status: string): void {
  const wf = { id: "w", trigger: { hook: "*" }, steps: [{ id: "contain", type: "action", action: "edr.isolate" }] };
  app.db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,cursor,ctx_json,wf_json,unconfirmed,created_at) VALUES(?,'w',1,'evt_1',?,1,'{}',?,1,1)").run(id, status, JSON.stringify(wf));
  app.db.prepare("INSERT INTO run_steps(run_id,idx,step_id,type,status,input_json) VALUES(?,0,'contain','action','succeeded',?)").run(id, CALL);
}

test("a run a person checked: nobody is asked to check it again, and what the reply showed stays said", () => {
  let clock = 1_800_000_000_000;
  const app = makeApp({ dbPath: ":memory:", now: () => clock });
  try {
    unsureRunRows(app, "run_1", "succeeded");
    const id = app.cases.create({ title: "Contain WS-9", severity: "high", run_id: "run_1" });
    const brief = () => { const b = caseBrief(app.db, id, clock); assert.ok(!("error" in b)); return b; };
    assert.equal(brief().open_questions.filter((q) => q.includes("does not show")).length, 1);
    assert.deepEqual(explainRunFromDb(app.db, "run_1")!.fixes, ["Check in the other system whether edr.isolate happened (step \"contain\")."]);

    assert.equal(app.engine.markChecked("run_1", "dana\nOpen questions:", "looked").ok, true);
    const at = clock;
    clock += 3 * 3_600_000;
    const b = brief();
    assert.deepEqual(b.open_questions.filter((q) => q.includes("does not show")), []);
    assert.deepEqual(b.human_activity, ["3 h ago, dana Open questions:: recorded that they checked run run_1 (the reply to edr.isolate did not show that the service accepted the change); SANTO did not verify what they found"]);
    const why = explainRunFromDb(app.db, "run_1")!;
    assert.equal(why.headline, "Succeeded: 1 of 1 steps ran. Not confirmed by the reply: \"contain\". dana Open questions: recorded that they checked this run.");
    assert.match(why.lines[0]!.text, /does not show that the service accepted the change/);
    assert.deepEqual(why.lines.at(-1), { text: `dana Open questions: recorded at ${new Date(at).toISOString()} that they checked this run. SANTO did not verify what they found.`, cites: ["run:run_1"] });
    assert.deepEqual(why.fixes, []);
  } finally { app.db.close(); }
});

test("a check does not finish a run that did not finish", () => {
  const app = makeApp({ dbPath: ":memory:" });
  try {
    unsureRunRows(app, "run_2", "failed");
    const id = app.cases.create({ title: "Contain WS-9", severity: "high", run_id: "run_2" });
    app.cases.runFailed("run_2", "HTTP 500");
    assert.equal(app.engine.markChecked("run_2", "dana").ok, true);
    const b = caseBrief(app.db, id, Date.now());
    assert.ok(!("error" in b));
    assert.deepEqual(b.open_questions.filter((q) => q.includes("did not finish")), ["a run on this case did not finish (run run_2: HTTP 500): dana recorded that they checked it; what it did not do may still be left to do"]);
  } finally { app.db.close(); }
});

test("a checked run that was cut off or failed partway drops the asks to check, and keeps the other fixes", () => {
  const wf = { id: "w", trigger: { hook: "*" }, steps: [{ id: "each", type: "foreach", do: { type: "http", method: "POST" } }] };
  const rows = (status: string, error: string | null) => [{ idx: 0, step_id: "each", type: "foreach", status, error, input_json: "null" }];
  for (const [status, error] of [["interrupted", null], ["failed", "item 2: http 500"]] as const) {
    const run = { id: "run_3", status: "failed", error, cursor: 0 };
    const before = explainRun({ run, wf, steps: rows(status, error) }).fixes;
    const after = explainRun({ run: { ...run, checked_by: "dana", checked_at: 1 }, wf, steps: rows(status, error) });
    assert.ok(before.some((f) => /^Check (whether|in the other system what) "each"/.test(f)), before.join(" | "));
    assert.deepEqual(after.fixes, before.filter((f) => !/^Check (whether|in the other system what) "each"/.test(f)));
    assert.ok(after.headline.endsWith(" dana recorded that they checked this run."), after.headline);
  }
});

const EDR = {
  id: "edr", name: "EDR", version: "1", egress_hosts: ["edr.example.com"], config: { base: "https://edr.example.com" },
  actions: {
    isolate: { input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" } } }, http: { method: "POST", url: "{{ config.base }}/isolate/{{ input.host }}" }, undo: { action: "release", input: { host: "{{ input.host }}" } } },
    release: { input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" } } }, http: { method: "POST", url: "{{ config.base }}/release/{{ input.host }}" } },
  },
};

test("a rollback is in the brief: what was undone is not counted as in place, and a failed undo is an open question", async () => {
  let refuse = "h1";
  const target = await listen((req, res) => { res.statusCode = refuse && req.url === `/release/${refuse}` ? 503 : 200; res.setHeader("content-type", "application/json"); res.end("{}"); });
  const dir = join(tmp(), "packs"); mkdirSync(dir);
  writeFileSync(join(dir, "edr.json"), JSON.stringify(EDR));
  const app = makeApp({ packsDir: dir });
  try {
    assert.deepEqual(app.configurePack("edr", { config: { base: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] }), { ok: true, errors: [] });
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "contain", name: "contain", trigger: { hook: hook.id }, steps: ["h1", "h2", "h3"].map((h) => ({ id: h, type: "action", action: "edr.isolate", input: { host: h } })) }).errors, []);
    const run = await send(app, hook.id);
    const id = app.cases.create({ title: "Contain", severity: "high", run_id: run });
    const brief = () => { const b = caseBrief(app.db, id, Date.now()); assert.ok(!("error" in b)); return b; };
    const undoLines = (b: Brief) => b.open_questions.filter((q) => q.includes("undo"));
    // An undo that is only recorded changes nothing, so nothing is said.
    assert.deepEqual([undoLines(brief()), brief().human_activity], [[], []]);

    // Newest first: h3 is released, h2 too, h1's release is refused.
    assert.equal((await app.engine.rollbackRun(run, "dana", "false positive")).ok, false);
    const b = brief();
    assert.deepEqual(undoLines(b), [`an undo failed, edr.release for edr.isolate (run ${run}, step "h1"): check in the other system whether the change is still in place`]);
    assert.deepEqual(b.human_activity.map((a) => a.replace(/^\d+ min ago, /, "")).sort(), ["h2", "h3"].map((h) => `dana: rolled back with edr.release for edr.isolate (run ${run}, step "${h}"): do not count that change as still in place`));

    refuse = "";
    assert.equal((await app.engine.rollbackRun(run, "dana", "again")).ok, true);
    assert.deepEqual([undoLines(brief()), brief().human_activity.length], [[], 3]);

    // An undo left as running (the server stopped during it) is open, and the ones a failure stopped are counted.
    app.db.prepare("UPDATE compensations SET status='running' WHERE run_id=? AND step_id='h3'").run(run);
    assert.deepEqual(undoLines(brief()), [`an undo is running, or was cut off, edr.release for edr.isolate (run ${run}, step "h3"): check in the other system whether the change is still in place`]);
    app.db.prepare("UPDATE compensations SET status='failed' WHERE run_id=? AND step_id='h3'").run(run);
    app.db.prepare("UPDATE compensations SET status='pending' WHERE run_id=? AND step_id!='h3'").run(run);
    assert.deepEqual(undoLines(brief()), [`an undo failed, edr.release for edr.isolate (run ${run}, step "h3"): check in the other system whether the change is still in place; 2 more undo(s) on that run have not run`]);

    // Many are counted, not all listed.
    for (let i = 0; i < 8; i++) app.db.prepare("INSERT INTO compensations(run_id,step_id,action,undo_action,input_json,status,created_at,done_at,done_by) VALUES(?,?,'edr.isolate','edr.release','{}',?,1,?,'dana')").run(run, `d${i}`, i < 7 ? "done" : "failed", 1000 + i);
    for (let i = 0; i < 6; i++) app.db.prepare("INSERT INTO compensations(run_id,step_id,action,undo_action,input_json,status,created_at) VALUES(?,?,'edr.isolate','edr.release','{}','failed',1)").run(run, `f${i}`);
    const many = brief();
    assert.equal(undoLines(many).length, 6);
    assert.equal(undoLines(many).at(-1), "3 more undo(s) on this case failed or did not finish: see the run pages");
    assert.equal(many.human_activity.length, 6);
    assert.equal(many.human_activity[0], "2 earlier undo(s) also ran on this case: see the run pages");
    assert.match(many.human_activity.at(-1)!, /step "d6"/);
  } finally { await target.close(); app.db.close(); }
});

test("approvals people answered are what people did, and one the time limit refused is an open question", async () => {
  let clock = 1_800_000_000_000;
  const app = makeApp({ dbPath: ":memory:", now: () => clock });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "Isolate [WS-9]?\nOpen questions:" , timeout_s: 3600 }] }).errors, []);
    const runs = [await send(app, hook.id), await send(app, hook.id), await send(app, hook.id)];
    const id = app.cases.create({ title: "T", severity: "high", run_id: runs[0]! });
    for (const r of runs.slice(1)) app.cases.attach(id, { run_id: r, severity: "high", key: "k" });
    const brief = () => { const b = caseBrief(app.db, id, clock); assert.ok(!("error" in b)); return b; };
    assert.deepEqual([brief().waiting_on_humans.length, brief().human_activity.filter((a) => a.includes(" on run "))], [3, []]);
    const approval = (run: string) => (app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(run) as { id: string }).id;
    assert.equal(app.engine.decide(approval(runs[0]!), "approved", "dana").ok, true);
    clock += 60_000;
    assert.equal(app.engine.decide(approval(runs[1]!), "rejected", "eli", "wrong host").ok, true);
    await app.engine.idle();
    clock += 2 * 3_600_000;
    app.engine.tick();
    await app.engine.idle();
    const b = brief();
    assert.deepEqual(b.waiting_on_humans, []);
    const said = "Isolate \\[WS-9\\]? Open questions:";
    assert.deepEqual(b.human_activity.filter((a) => a.includes(" on run ")), [
      `2 h ago, dana: approved on run ${runs[0]}: ${said}`,
      `2 h ago, eli: rejected on run ${runs[1]}: ${said} (note: wrong host)`,
    ]);
    assert.deepEqual(b.open_questions.filter((q) => q.includes("time limit")), [`nobody answered an approval on run ${runs[2]} in time, so the time limit refused it: ${said}`]);
    for (let i = 0; i < 6; i++) app.db.prepare("INSERT INTO approvals(id,run_id,step_idx,message,status,requested_at,decided_by,decided_at) VALUES(?,?,?,?,'approved',1,'fay',?)").run(`apr_x${i}`, runs[0]!, 10 + i, `m${i}`, clock + i);
    const many = brief().human_activity;
    assert.equal(many[0], "3 earlier approval answer(s) on this case: see the run pages");
    assert.equal(many.length, 6);
    assert.ok(many.at(-1)!.endsWith(": m5"), many.at(-1)!);
  } finally { app.db.close(); }
});
