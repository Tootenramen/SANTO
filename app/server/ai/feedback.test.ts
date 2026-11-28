// Feedback flywheel proof: human decisions after an agent's proposals become acceptance metrics and pseudonymized cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db.ts";
import { agentFeedback, summarize, feedbackCases } from "./feedback.ts";

test("decisions after agent proposals: joined, summarized by verdict and confidence band, exported pseudonymized", () => {
  const dir = mkdtempSync(join(tmpdir(), "hf-fb-"));
  const db = openDb(join(dir, "t.db"));
  try {
    let t = 1000;
    const run = (id: string, out: unknown, decision?: string, extraSteps: { idx: number; type: string; out?: unknown }[] = []) => {
      db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)").run(`evt_${id}`, "hk", t, "POST", Buffer.from(JSON.stringify({ user: "a.kim@corp.example", ip: "198.51.100.7" })), "x");
      db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,ctx_json,created_at) VALUES(?,?,?,?,?,?,?)").run(id, "wf", 1, `evt_${id}`, "succeeded", "{}", t++);
      db.prepare("INSERT INTO run_steps(run_id,idx,step_id,type,status,output_json) VALUES(?,?,?,?,?,?)").run(id, 0, "investigate", "agent", "succeeded", JSON.stringify(out));
      for (const s of extraSteps) db.prepare("INSERT INTO run_steps(run_id,idx,step_id,type,status,output_json) VALUES(?,?,?,?,?,?)").run(id, s.idx, `s${s.idx}`, s.type, "succeeded", JSON.stringify(s.out ?? {}));
      if (decision) db.prepare("INSERT INTO approvals(id,run_id,step_idx,message,status,requested_at,decided_by,decided_at) VALUES(?,?,?,?,?,?,?,?)").run(`ap_${id}`, id, 2, "go?", decision, t, "ana", t + 5);
    };
    const mal = (c: number) => ({ final: { verdict: "malicious", severity: "high", confidence: c }, escalate: false, proposed_actions: [{ tool: "edr.isolate_host", args: {} }] });
    run("r1", mal(0.9), "approved");
    run("r2", mal(0.9), "approved");
    run("r3", mal(0.65), "rejected");
    run("r4", { final: { verdict: "unknown", severity: "low", confidence: 0.3 }, escalate: true, proposed_actions: [] }, "approved");
    run("r5", { final: { verdict: "benign", severity: "low", confidence: 0.9 }, escalate: false, proposed_actions: [] }, "approved"); // nothing put to a human
    run("r6", mal(0.9)); // still pending
    run("r7", "not json{", "approved");

    const rows = agentFeedback(db);
    assert.deepEqual(rows.map((r) => `${r.run_id}:${r.decision}`).sort(), ["r1:approved", "r2:approved", "r3:rejected", "r4:approved"]);
    const s = summarize(rows);
    assert.deepEqual([s.decisions, s.approved, s.acceptance], [4, 3, 0.75]);
    assert.deepEqual(s.by_verdict.malicious, { approved: 2, rejected: 1, acceptance: 0.667 });
    assert.deepEqual(s.by_band.high, { approved: 2, rejected: 0, acceptance: 1 });
    assert.deepEqual(s.by_band.medium, { approved: 0, rejected: 1, acceptance: 0 });
    assert.deepEqual([s.escalated_then_approved, s.escalated_then_rejected], [1, 0]);

    const cases = feedbackCases(db, rows, "salt");
    assert.equal(cases.length, 4);
    assert.ok(cases.every((c) => !c.event.includes("a.kim@corp.example") && !c.event.includes("198.51.100.7")), "exported events are pseudonymized");
    assert.deepEqual(cases.find((c) => c.id === "fb-r3")!.ai, { verdict: "malicious", severity: "high", confidence: 0.65, proposed: ["edr.isolate_host"] });
    assert.deepEqual(summarize([]).acceptance, null);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
