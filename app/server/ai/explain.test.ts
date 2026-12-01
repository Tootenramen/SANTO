// AI-6 proof: the explainer cites step ids and event fields, names the fix, and is exact (snapshot-style assertions
// on the whole text). Real runs through the engine, then explainRunFromDb.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { explainTrigger, explainRun, explainRunFromDb } from "./explain.ts";
import type { Wf } from "./explain.ts";
import { makeApp, listen } from "../../tests/helpers.ts";
import type { AIProvider } from "./provider.ts";

const WF: Wf = { id: "triage", trigger: { hook: "hk_a", when: "event.body.severity >= 7 && event.body.source == 'edr'" }, steps: [{ id: "log", type: "log", message: "x" }] };
const ev = (body: unknown, hook = "hk_a") => ({ id: "evt_1", hook, body });

test("trigger: started, false with field values, missing field, wrong hook, disabled, bad expression", () => {
  assert.deepEqual(explainTrigger(WF, ev({ severity: 9, source: "edr" })).headline, 'Started: trigger.when was true (event.body.severity = 9, event.body.source = "edr").');
  const no = explainTrigger(WF, ev({ severity: 3, source: "edr" }));
  assert.equal(no.headline, 'Not started: trigger.when was false (event.body.severity = 3, event.body.source = "edr").');
  assert.deepEqual(no.lines[0]!.cites, ["workflow:triage", "event:evt_1", "event.body.severity", "event.body.source"]);
  assert.deepEqual(explainTrigger(WF, ev({ sev: 9, source: "edr" })).fixes, ["event.body.severity is missing from this event: check the field name against the hook's learned shape."]);
  assert.equal(explainTrigger(WF, ev({}, "hk_b")).headline, "Not started: the event came from hook hk_b, the workflow listens to hk_a.");
  assert.equal(explainTrigger(WF, ev({}), false).headline, 'Not started: workflow "triage" is disabled.');
  assert.match(explainTrigger({ ...WF, trigger: { hook: "*", when: "nope(" } }, ev({})).headline, /^Not started: trigger.when could not be evaluated/);
});

test("pure run: skipped with reasons, taint failure names the AI step and the fix", () => {
  const wf: Wf = { id: "w", trigger: { hook: "*" }, steps: [
    { id: "triage", type: "ai", instruction: "t" },
    { id: "page", type: "http", when: "event.body.sev == 'high'", url: "x" },
    { id: "notify", type: "http", url: "x" },
  ] };
  const why = explainRun({
    run: { id: "run_1", status: "failed", error: "notify: tainted_input_requires_approval: add an approval step after the AI step", cursor: 2 }, wf,
    steps: [
      { idx: 0, step_id: "triage", type: "ai", status: "succeeded", error: null, output_json: JSON.stringify({ json: { severity: "high" } }) },
      { idx: 1, step_id: "page", type: "http", status: "skipped", error: null },
      { idx: 2, step_id: "notify", type: "http", status: "failed", error: "tainted_input_requires_approval: add an approval step after the AI step" },
    ],
    scope: { event: { body: { sev: "low" } } },
  });
  assert.equal(why.headline, 'Failed at "notify": uses values derived from AI output (step triage) with no human approval after the AI step.');
  assert.deepEqual(why.lines.map((l) => l.text), [
    'Ran "triage" (ai) (model output is untrusted; severity high).',
    'Skipped "page": its condition `event.body.sev == \'high\'` was false (event.body.sev = "low").',
    '"notify" (http) uses values derived from AI output (step triage) with no human approval after the AI step.',
  ]);
  assert.deepEqual(why.lines[1]!.cites, ["step:page", "event.body.sev"]);
  assert.deepEqual(why.fixes, ['Insert an approval step after "triage" and before "notify" so a human sees what will be sent.']);
});

test("real runs from the store: success with approval, rejection, http failure", async () => {
  const target = await listen((req, res) => { res.writeHead(req.url === "/bad" ? 503 : 200); res.end("{}"); });
  const ai: AIProvider = { name: "x", async complete() { return { text: '{"severity":"high","summary":"s"}', model: "m", provider: "x" }; } };
  const app = makeApp({ ai });
  try {
    const hook = app.createHook({ name: "a", auth: "none" });
    const send = (b: unknown) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(b)), authReason: "t", source: "t" });
    assert.deepEqual(app.saveWorkflow({ id: "ok", name: "ok", trigger: { hook: hook.id, when: "event.body.kind == 'ok'" }, steps: [
      { id: "triage", type: "ai", instruction: "t", input: "{{ event.body }}" },
      { id: "gate", type: "approval", message: "send?" },
      { id: "send", type: "http", method: "POST", url: `${target.url}/good`, body: { s: "{{ steps.triage.json.severity }}" } },
    ] }).errors, []);
    assert.deepEqual(app.saveWorkflow({ id: "bad", name: "bad", trigger: { hook: hook.id, when: "event.body.kind == 'bad'" }, steps: [
      { id: "call", type: "http", url: `${target.url}/bad` },
    ] }).errors, []);

    const r1 = send({ kind: "ok" }).runs[0]!;
    await app.engine.idle();
    assert.equal(explainRunFromDb(app.db, r1)!.headline, 'Waiting for a human approval at "gate".');
    const apr = (id: string) => (app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(id) as { id: string }).id;
    app.engine.decide(apr(r1), "approved", "dana");
    await app.engine.idle();
    const w1 = explainRunFromDb(app.db, r1)!;
    assert.equal(w1.headline, "Succeeded: 3 of 3 steps ran.");
    assert.deepEqual(w1.lines.map((l) => l.text), ['Ran "triage" (ai) (model output is untrusted; severity high).', 'Ran "gate" (approval) (approved by dana).', 'Ran "send" (http) (HTTP 200).']);

    const r2 = send({ kind: "ok" }).runs[0]!;
    await app.engine.idle();
    app.engine.decide(apr(r2), "rejected", "lee", "not convinced");
    await app.engine.idle();
    const w2 = explainRunFromDb(app.db, r2)!;
    assert.equal(w2.headline, 'Stopped: a human rejected the approval at "gate".');
    assert.match(w2.lines[1]!.text, /^A human rejected "gate" \(lee: not convinced\); nothing after it ran\.$/);
    assert.ok(w2.lines[1]!.cites[1]!.startsWith("approval:"));

    const r3 = send({ kind: "bad" }).runs[0]!;
    await app.engine.idle();
    const w3 = explainRunFromDb(app.db, r3)!;
    assert.equal(w3.headline, 'Failed at "call": got HTTP 503 from the target.');
    assert.deepEqual(w3.fixes, ["The target failed: retry later or add retries."]);
    assert.equal(explainRunFromDb(app.db, "run_nope"), undefined);
  } finally { await target.close(); }
});

test("a refused secret, a missing secret and a moved address are named, not blamed on field names", async () => {
  const target = await listen((_req, res) => { res.writeHead(200); res.end("{}"); });
  const app = makeApp({ dbPath: ":memory:" });
  try {
    const hook = app.createHook({ name: "a", auth: "none" });
    app.secrets.set("EDR_TOKEN", "made-up-value-1");
    app.secrets.vault.setScopes("EDR_TOKEN", { workflows: ["someone-else"] }, "test");
    const flows: [string, Record<string, unknown>][] = [
      ["limited", { id: "call", type: "http", url: `${target.url}/x`, headers: { authorization: "Bearer {{ secrets.EDR_TOKEN }}" } }],
      ["absent", { id: "call", type: "http", url: `${target.url}/x`, headers: { authorization: "Bearer {{ secrets.NOT_THERE }}" } }],
      ["moved", { id: "call", type: "http", url: `${target.url}/items/{{ event.body.id }}/sessions` }],
    ];
    for (const [id, step] of flows) assert.deepEqual(app.saveWorkflow({ id, name: id, trigger: { hook: hook.id }, steps: [step] }).errors, [], id);
    const runs = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ id: ".." })), authReason: "t", source: "t" }).runs;
    await app.engine.idle();
    const by = new Map(runs.map((r) => [(app.db.prepare("SELECT workflow_id AS w FROM runs WHERE id=?").get(r) as { w: string }).w, explainRunFromDb(app.db, r)!]));
    assert.equal(by.get("limited")!.headline, 'Failed at "call": could not use the secret EDR_TOKEN: its limit does not include workflow "limited".');
    assert.deepEqual(by.get("limited")!.fixes, ["If this workflow should have it, an admin can add it under Settings, Secrets, Limit on EDR_TOKEN."]);
    assert.equal(by.get("absent")!.headline, 'Failed at "call": uses the secret NOT_THERE, and no secret has that name.');
    assert.deepEqual(by.get("absent")!.fixes, ["Add the secret NOT_THERE under Settings, or correct the name."]);
    assert.equal(by.get("moved")!.headline, 'Failed at "call": sent nothing: what {{ event.body.id }} put into the web address would have changed where the request goes.');
    assert.deepEqual(by.get("moved")!.fixes, ['Look at what the event sent for {{ event.body.id }}: in the path it was empty, "." or "..", or held "?" or "#".']);
  } finally { await target.close(); app.db.close(); }
});

test("the pack forms of the secret errors, in the engine's and vault's words", () => {
  const wf: Wf = { id: "w", trigger: { hook: "*" }, steps: [{ id: "c", type: "action" }] };
  const why = (error: string) => explainRun({ run: { id: "r", status: "failed", error, cursor: 0 }, wf, steps: [{ idx: 0, step_id: "c", type: "action", status: "failed", error }] });
  assert.equal(why("expression: secret SLACK_TOKEN is not available to pack slack").headline, 'Failed at "c": could not use the secret SLACK_TOKEN: its limit does not include pack "slack".');
  assert.deepEqual(why("expression: unknown secret SLACK_TOKEN (set it for pack slack)").lines.map((l) => l.text), ['"c" (action) uses the secret SLACK_TOKEN, which pack "slack" needs, and no secret has that name.']);
  assert.deepEqual(why("expression: pack slack did not declare secret OTHER").fixes, ['Fix pack "slack": list OTHER among the secrets it declares.']);
  assert.deepEqual(why("expression: unexpected token").fixes, ["Fix the expression; check field names against the hook's learned shape."]);
});

test("a step a restart cut off is named, with what to check, not left out", async () => {
  let arrived!: () => void;
  const hit = new Promise<void>((r) => { arrived = r; });
  let release!: () => void;
  const target = await listen((_req, res) => { arrived(); release = () => { res.writeHead(200); res.end("{}"); }; });
  const app = makeApp({ dbPath: ":memory:" });
  try {
    const hook = app.createHook({ name: "a", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "block", type: "http", method: "POST", url: `${target.url}/block` }] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
    await hit;
    assert.deepEqual(app.engine.recover().interrupted, [run]); // what the next start does with a step that was under way
    const why = explainRunFromDb(app.db, run)!;
    assert.equal(why.headline, 'Cut off at "block": the server stopped while this step ran. It may or may not have taken effect, and SANTO did not try it again.');
    assert.deepEqual(why.lines.map((l) => [l.text, l.cites]), [['"block" (http) was cut off: the server stopped while this step ran. It may or may not have taken effect, and SANTO did not try it again.', ["step:block"]]]);
    assert.deepEqual(why.fixes, ['Check whether "block" took effect, in the system it acts on, before you run any of this again.']);
    release();
    await app.engine.idle();
  } finally { await target.close(); app.db.close(); }
});

test("a call whose reply did not confirm it, or whose text was cut, does not read as a plain success", () => {
  const wf: Wf = { id: "w", trigger: { hook: "*" }, steps: [{ id: "hold", type: "action" }, { id: "each", type: "foreach" }, { id: "note", type: "log" }] };
  const call = (action: string, more: object) => ({ action, pack_version: "1", pack_sha256: "ab", ...more });
  const row = (idx: number, step_id: string, type: string, record: unknown) => ({ idx, step_id, type, status: "succeeded", error: null, input_json: JSON.stringify(record) });
  const why = explainRun({ run: { id: "r", status: "succeeded", error: null, cursor: 3 }, wf, steps: [
    row(0, "hold", "action", call("edr.isolate", { confirmed: false, clipped: ["comment"] })),
    // a record too large to keep still lists its marked calls; only the engine's records count (they carry the pack digest)
    row(1, "each", "foreach", { truncated: true, bytes: 200000, requests: [call("edr.hold", { confirmed: false }), call("edr.hold", { confirmed: false }), call("chat.post", { clipped: ["text"] })] }),
    row(2, "note", "log", { confirmed: false, action: "sent.by_a_sender", clipped: ["x"] }),
  ] });
  assert.deepEqual(why.lines.map((l) => l.text), [
    'Ran "hold" (action). The reply to edr.isolate does not show that the service accepted the change. Cut to fit the service\'s length limit: comment (edr.isolate).',
    'Ran "each" (foreach). The reply to edr.hold does not show that the service accepted the change. Cut to fit the service\'s length limit: text (chat.post).',
    'Ran "note" (log).',
  ]);
  assert.equal(why.headline, 'Succeeded: 3 of 3 steps ran. Not confirmed by the reply: "hold", "each".');
  assert.deepEqual(why.fixes, ['Check in the other system whether edr.isolate happened (step "hold").', 'Check in the other system whether edr.hold happened (step "each").']);
});

test("a real run's unconfirmed and cut call is read from the store, also when its record was too large to keep", async () => {
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { res.setHeader("content-type", "application/json"); res.end('{"done":false}'); }); });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    note: { input_schema: { type: "object", required: ["text", "title"], properties: { text: { type: "string" }, title: { type: "string", maxLength: 20 } } }, clip: ["title"],
      http: { method: "POST", url: `${mock.url}/note`, body: { text: "{{ input.text }}", title: "{{ input.title }}" } }, requires_approval: true, accepted_when: "output.body.done == true" },
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" },
      { id: "act", type: "action", action: "t.note", input: { text: "{{ event.body.text }}", title: "a title longer than twenty characters" } }] }).errors, []);
    for (const size of [10, 150_000]) {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ text: "x".repeat(size) })), authReason: "t", source: String(size) }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      const why = explainRunFromDb(app.db, run)!;
      assert.equal(why.headline, 'Succeeded: 2 of 2 steps ran. Not confirmed by the reply: "act".', String(size));
      assert.equal(why.lines[1]!.text, 'Ran "act" (action). The reply to t.note does not show that the service accepted the change. Cut to fit the service\'s length limit: title (t.note).', String(size));
    }
  } finally { await mock.close(); }
});

test("a loop or parallel step that failed says what it may have sent, with what its record kept", () => {
  const wf: Wf = { id: "w", trigger: { hook: "*" }, steps: [{ id: "act", type: "foreach", do: { id: "one", type: "action" } }] };
  const why = (input_json: string | null, error = "item 1: http 500", more: object = {}, steps = wf.steps, status = "failed") => explainRun({
    run: { id: "r", status, error, cursor: status === "failed" ? 0 : 1 }, wf: { ...wf, steps: [{ ...steps[0]!, ...more }] },
    steps: [{ idx: 0, step_id: "act", type: steps[0]!.type, status: "failed", error, input_json }] });
  const kept = JSON.stringify({ partway: true, requests: [{ action: "edr.isolate", pack_sha256: "ab", confirmed: false }, { action: "chat.post", pack_sha256: "ab", clipped: ["text"] }] });
  const some = "Calls it made before it failed may have reached the other system, and not all of them are listed here.";
  const none = "Calls it made before it failed may have reached the other system, and they are not listed here.";
  const marks = "The reply to edr.isolate does not show that the service accepted the change. Cut to fit the service's length limit: text (chat.post).";
  const check = 'Check in the other system what "act" sent before you run any of this again.';
  const unsure = 'Check in the other system whether edr.isolate happened (step "act").';
  const withMarks = why(kept);
  assert.equal(withMarks.headline, `Failed at "act": item 1: got HTTP 500 from the target. ${marks} ${some}`);
  const careful = 'The target failed. If this call changes something, it may still have taken effect: check there before you send it again.';
  assert.deepEqual(withMarks.fixes, [unsure, check, careful]);
  const bare = why(null);
  assert.equal(bare.headline, `Failed at "act": item 1: got HTTP 500 from the target. ${none}`);
  assert.deepEqual(bare.fixes, [check, careful]);
  // the run went on past it: the headline still names the call the reply did not confirm
  const wentOn = why(kept, "item 1: http 500", { continue_on_error: true }, wf.steps, "succeeded");
  assert.equal(wentOn.headline, 'Succeeded: 1 of 1 steps ran. Failed, and the run went on: "act". Not confirmed by the reply: "act".');
  assert.equal(wentOn.lines[0]!.text, `"act" (foreach) item 1: got HTTP 500 from the target. ${marks} ${some} The workflow continued (continue_on_error).`);
  // nothing can have gone out: the list was refused before the first item, or the inside only computes
  for (const error of ["foreach: items must resolve to an array", "foreach_limit: 9 items exceeds max_items 5"]) assert.deepEqual(why(null, error).fixes, [], error);
  assert.deepEqual(why(null, "item 1: boom", {}, [{ id: "act", type: "foreach", do: { id: "one", type: "set" } }]).fixes, []);
  assert.deepEqual(why(null, "b: boom", {}, [{ id: "act", type: "parallel", branches: [{ id: "a", type: "set" }, { id: "b", type: "http" }] }]).fixes, [check]);
});

test("a loop stopped because a request changed midway says so, without the engine's code word", () => {
  const wf: Wf = { id: "w", trigger: { hook: "*" }, steps: [{ id: "act", type: "foreach", do: { id: "one", type: "action" } }] };
  const error = "changed_midway: a request changed after it was approved, after some of this step's calls had gone out. Nothing more is sent, and it is not asked again.";
  const why = explainRun({ run: { id: "r", status: "failed", error, cursor: 0 }, wf, steps: [{ idx: 0, step_id: "act", type: "foreach", status: "failed", error, input_json: null }] });
  assert.equal(why.headline, 'Failed at "act": stopped: a request changed after it was approved, after some of its calls had gone out. Nothing more was sent, and approval was not asked again, because approving would run the step from the start and send those calls twice. Calls it made before it failed may have reached the other system, and they are not listed here.');
  assert.deepEqual(why.fixes, ['Check in the other system what "act" sent before you run any of this again.']);
});

test("a server error on a call that may change something does not advise a blind retry", () => {
  const fix = (step: object) => explainRun({ run: { id: "r", status: "failed", error: "http 502", cursor: 0 }, wf: { id: "w", trigger: { hook: "*" }, steps: [{ id: "c", type: "http", ...step }] },
    steps: [{ idx: 0, step_id: "c", type: "http", status: "failed", error: "http 502" }] }).fixes;
  const careful = ["The target failed. If this call changes something, it may still have taken effect: check there before you send it again."];
  for (const step of [{ method: "POST" }, { method: "delete" }, { type: "action" }]) assert.deepEqual(fix(step), careful, JSON.stringify(step));
  for (const step of [{}, { method: "GET" }, { method: "head" }]) assert.deepEqual(fix(step), ["The target failed: retry later or add retries."], JSON.stringify(step));
});

test("a real loop that failed partway is explained with the call it did not confirm", async () => {
  const mock = await listen((req, res) => { let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    if (body.includes("bad")) { res.writeHead(500); res.end("no"); return; }
    res.setHeader("content-type", "application/json"); res.end('{"done":false}'); }); });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    note: { input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" } } },
      http: { method: "POST", url: `${mock.url}/note`, body: { host: "{{ input.host }}" } }, requires_approval: true, accepted_when: "output.body.done == true" } } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" },
      { id: "act", type: "foreach", items: "{{ event.body.hosts }}", do: { id: "one", type: "action", action: "t.note", input: { host: "{{ item }}" } } }] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ hosts: ["first", "bad"] })), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
    await app.engine.idle();
    const why = explainRunFromDb(app.db, run)!;
    assert.equal(why.headline, 'Failed at "act": item 1: got HTTP 500 from the target. The reply to t.note does not show that the service accepted the change. Calls it made before it failed may have reached the other system, and not all of them are listed here.');
    assert.deepEqual(why.fixes, ['Check in the other system whether t.note happened (step "act").', 'Check in the other system what "act" sent before you run any of this again.', 'The target failed. If this call changes something, it may still have taken effect: check there before you send it again.']);
  } finally { await mock.close(); }
});

test("a step that failed while the run went on is in the headline, so the run does not read as a plain success", () => {
  const wf: Wf = { id: "w", trigger: { hook: "*" }, steps: [{ id: "page", type: "http", continue_on_error: true }, { id: "lookup", type: "http", continue_on_error: true }, { id: "send", type: "http" }] };
  const row = (idx: number, step_id: string, status: string) => ({ idx, step_id, type: "http", status, error: status === "failed" ? "http 404" : null });
  const ok = explainRun({ run: { id: "r", status: "succeeded", error: null, cursor: 3 }, wf, steps: [row(0, "page", "failed"), row(1, "lookup", "failed"), row(2, "send", "succeeded")] });
  assert.equal(ok.headline, 'Succeeded: 3 of 3 steps ran. Failed, and the run went on: "page", "lookup".');
  // the step the run stopped at is already the headline; only the ones it went past are added
  const stopped = explainRun({ run: { id: "r", status: "failed", error: "send: http 404", cursor: 2 }, wf, steps: [row(0, "page", "failed"), row(1, "lookup", "succeeded"), row(2, "send", "failed")] });
  assert.equal(stopped.headline, 'Failed at "send": got HTTP 404 from the target. Failed, and the run went on: "page".');
});

test("an error inside a loop or a parallel step gets the same words and fix as outside one, for the call that failed", () => {
  const why = (step: object, error: string) => explainRun({ run: { id: "r", status: "failed", error, cursor: 0 }, wf: { id: "w", trigger: { hook: "*" }, steps: [{ id: "act", type: "foreach", ...step }] },
    steps: [{ idx: 0, step_id: "act", type: (step as { type?: string }).type ?? "foreach", status: "failed", error }] });
  const tail = " Calls it made before it failed may have reached the other system, and they are not listed here.";
  const check = 'Check in the other system what "act" sent before you run any of this again.';
  const post = why({ do: { id: "one", type: "http", method: "POST" } }, "item 3: http 502");
  assert.equal(post.headline, `Failed at "act": item 3: got HTTP 502 from the target.${tail}`);
  assert.deepEqual(post.fixes, [check, "The target failed. If this call changes something, it may still have taken effect: check there before you send it again."]);
  const secret = why({ do: { id: "one", type: "action" } }, "item 0: expression: unknown secret EDR_TOKEN");
  assert.equal(secret.headline, `Failed at "act": item 0: uses the secret EDR_TOKEN, and no secret has that name.${tail}`);
  assert.deepEqual(secret.fixes, [check, "Add the secret EDR_TOKEN under Settings, or correct the name."]);
  // a branch is named by its id, and the retry advice follows what that branch does, not another one
  const two = { type: "parallel", branches: [{ id: "look", type: "http" }, { id: "hold", type: "action" }] };
  assert.deepEqual(why(two, "look: http 503").fixes, [check, "The target failed: retry later or add retries."]);
  assert.equal(why(two, "hold: http 503").fixes[1], "The target failed. If this call changes something, it may still have taken effect: check there before you send it again.");
  // words no rule knows stay as the engine wrote them, and a prefix that names no branch is not taken for one
  assert.equal(why(two, "hold: boom").headline, `Failed at "act": failed: hold: boom.${tail}`);
  assert.equal(why(two, "other: http 503").headline, `Failed at "act": failed: other: http 503.${tail}`);
});
