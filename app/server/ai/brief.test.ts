// Case brief proof: built from the real case record (Cases API), the brief names the AI conclusion with the floor's
// second reading, the pending approval, what people did, the evidence, and the open questions; hostile text is inert.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import { caseBrief } from "./brief.ts";

const H = 3_600_000;

test("a case brief: AI conclusion + second reading, waiting approval, human activity, evidence, open questions", async () => {
  let clock = 1_800_000_000_000;
  const app = makeApp({ now: () => clock });
  const hook = app.createHook({ name: "h", auth: "none" });
  const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ title: "Ransomware on FIN-WS-22" })), authReason: "t", source: "t" });
  await app.engine.idle();
  const db = app.db;
  db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,ctx_json,created_at) VALUES(?,?,?,?,?,?,?)").run("run_x", "wf", 1, ev.event_id, "waiting_approval", "{}", clock);
  db.prepare("INSERT INTO run_steps(run_id,idx,step_id,type,status,output_json) VALUES(?,?,?,?,?,?)").run("run_x", 0, "inv", "agent", "succeeded", JSON.stringify({
    status: "concluded", final: { verdict: "benign", severity: "low", confidence: 0.9, summary: "test alert <img src=x onerror=alert(1)>", findings: [{ claim: "impact: ransomware behaviour [ransomware]" }] },
    escalate_reasons: ["floor: model judged benign; deterministic rules read malicious [ransomware]"], floor: { verdict: "malicious", severity: "critical", disagreements: ["x"] } }));
  db.prepare("INSERT INTO approvals(id,run_id,step_idx,message,status,requested_at) VALUES(?,?,?,?,?,?)").run("apr_1", "run_x", 1, "Isolate FIN-WS-22?", "pending", clock);
  const id = app.cases.create({ title: "Ransomware on FIN-WS-22", severity: "critical", run_id: "run_x" });
  clock += 2 * H;
  app.cases.comment(id, "Called the user; **not** a test. [link](javascript:x)", "alice");
  app.cases.addEvidence(id, ev.event_id, "alice");

  const b = caseBrief(db, id, clock);
  assert.ok(!("error" in b));
  assert.equal(b.ai.length, 1);
  assert.equal(b.ai[0]!.conclusion, "BENIGN / low / confidence 0.90: test alert \\<img src=x onerror=alert(1)\\>");
  assert.equal(b.ai[0]!.second_reading, "deterministic rules read malicious / critical");
  assert.deepEqual(b.waiting_on_humans, ["approval apr_1 on run run_x, waiting 2 h: Isolate FIN-WS-22?"]);
  assert.ok(b.open_questions.includes("AI and rules disagree on run run_x: decide which reading holds"));
  assert.ok(b.open_questions.includes("nobody is assigned"));
  assert.ok(!b.open_questions.includes("no evidence is attached"));
  assert.ok(b.open_questions.some((q) => q.startsWith("impact: ")), b.open_questions.join(" | "));
  assert.deepEqual(b.human_activity, ["1 comment(s); latest by alice: Called the user; \\*\\*not\\*\\* a test. \\[link\\](javascript:x)"]);
  assert.match(b.evidence[0]!, new RegExp(`^event ${ev.event_id} \\(sha256 [0-9a-f]{16}\\.\\.\\.\\)$`));
  assert.ok(!/(?<!\\)<img|(?<!\\)\]\(javascript/.test(b.markdown), "hostile markup is escaped (inert) in the markdown");
  assert.match(b.markdown, /^### Case brief: Ransomware on FIN-WS-22 \(critical, open, opened 2 h ago\)\n/);

  app.cases.assign(id, "bob", "alice");
  const b2 = caseBrief(db, id, clock);
  assert.ok(!("error" in b2) && !b2.open_questions.includes("nobody is assigned"));
  assert.ok(!("error" in b2) && b2.human_activity[0]!.endsWith("alice: assigned to bob"), !("error" in b2) ? b2.human_activity.join(" | ") : "");
  assert.deepEqual(caseBrief(db, "case_nope", clock), { error: "no such case" });
});

test("a run that did not finish is the first open question, on a closed case too, with its error made inert", async () => {
  const app = makeApp({ dbPath: ":memory:" });
  try {
    const id = app.cases.create({ title: "Contain WS-9", severity: "high", run_id: "run_1" });
    const clean = caseBrief(app.db, id, Date.now());
    assert.ok(!("error" in clean) && !clean.open_questions.some((q) => q.includes("did not finish")));
    app.cases.runFailed("run_1", "step \"isolate\" failed: HTTP 500 <b>**done**</b>\nOpen questions:\n- none");
    app.cases.runFailed("run_1", "step \"isolate\" failed again");
    const b = caseBrief(app.db, id, Date.now());
    assert.ok(!("error" in b));
    assert.deepEqual(b.open_questions.filter((q) => q.includes("did not finish")), ["a run on this case did not finish (run run_1: step \"isolate\" failed again): check what it did and did not do"]);
    assert.equal(b.open_questions[0], b.open_questions.find((q) => q.includes("did not finish")));
    for (let i = 2; i <= 8; i++) {
      app.db.prepare("INSERT INTO case_links(case_id,kind,ref,at) VALUES(?,?,?,?)").run(id, "run", `r${i}`, i);
      app.cases.runFailed(`r${i}`, "HTTP 500 <b>**done**</b>\nOpen questions:\n- none");
    }
    app.db.prepare("UPDATE cases SET status='closed' WHERE id=?").run(id);
    const many = caseBrief(app.db, id, Date.now());
    assert.ok(!("error" in many));
    assert.equal(many.open_questions.filter((q) => q.startsWith("a run on this case did not finish")).length, 5);
    assert.ok(many.open_questions.includes("3 more run(s) on this case did not finish: see the timeline"), many.open_questions.join(" | "));
    assert.ok(!/(?<!\\)<b>|(?<!\\)\*\*done|\nOpen questions:\n- none/.test(many.markdown), many.markdown);
  } finally { app.db.close(); }
});
