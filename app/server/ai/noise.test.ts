// Noise suggestions proof: only all-benign, high-confidence, never-contested signatures are proposed; one counterexample
// disqualifies a signature; nothing is ever suppressed (the function only reads).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db.ts";
import { noiseSuggestions } from "./noise.ts";

const NOW = 1_800_000_000_000;

test("recurring benign signatures are proposed with evidence; any counterexample keeps a human in the loop", () => {
  const dir = mkdtempSync(join(tmpdir(), "hf-noise-"));
  const db = openDb(join(dir, "t.db"));
  try {
    let n = 0;
    const run = (wf: string, hook: string, final: unknown, o: { escalate?: boolean; rejected?: boolean; at?: number } = {}) => {
      const id = `run_${n++}`, at = o.at ?? NOW - 3600_000 - n;
      db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)").run(`evt_${id}`, hook, at, "POST", Buffer.from("{}"), "x");
      db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,ctx_json,created_at) VALUES(?,?,?,?,?,?,?)").run(id, wf, 1, `evt_${id}`, "succeeded", "{}", at);
      db.prepare("INSERT INTO run_steps(run_id,idx,step_id,type,status,output_json) VALUES(?,?,?,?,?,?)").run(id, 0, "inv", "agent", "succeeded", JSON.stringify({ final, escalate: !!o.escalate }));
      if (o.rejected) db.prepare("INSERT INTO approvals(id,run_id,step_idx,message,status,requested_at) VALUES(?,?,?,?,?,?)").run(`ap_${id}`, id, 1, "m", "rejected", at);
    };
    const benign = (rule: string, c = 0.9) => ({ verdict: "benign", confidence: c, findings: [{ claim: `routine: routine job completed [${rule}]` }] });
    db.exec("BEGIN");
    for (let i = 0; i < 12; i++) run("wf-backup", "hk_backup", benign("completed-ok"));
    for (let i = 0; i < 12; i++) run("wf-login", "hk_idp", benign("normal-login"));
    run("wf-login", "hk_idp", { ...benign("normal-login"), verdict: "suspicious" }); // one counterexample
    for (let i = 0; i < 12; i++) run("wf-cert", "hk_pki", benign("completed-ok"), { rejected: i === 3 }); // a human said no once
    for (let i = 0; i < 12; i++) run("wf-heart", "hk_siem", benign("completed-ok", i === 0 ? 0.6 : 0.9)); // one low-confidence run
    for (let i = 0; i < 12; i++) run("wf-loud", "hk_l", benign("completed-ok", 7)); // out-of-range model confidence is not "sure"
    for (let i = 0; i < 5; i++) run("wf-rare", "hk_x", benign("test")); // too few
    for (let i = 0; i < 12; i++) run("wf-old", "hk_old", benign("test"), { at: NOW - 40 * 86_400_000 - i }); // outside the window
    run("wf-junk", "hk_j", "not an object");
    db.exec("COMMIT");

    const s = noiseSuggestions(db, { now: NOW });
    assert.deepEqual(s.map((x) => [x.workflow_id, x.hook_id, x.rules, x.runs]), [["wf-backup", "hk_backup", ["completed-ok"], 12]]);
    assert.equal(s[0]!.sample_runs.length, 5);
    assert.equal(s[0]!.mean_confidence, 0.9);
    assert.match(s[0]!.proposal, /^12 runs of wf-backup on hk_backup \(rules completed-ok\) were all judged benign/);
    assert.ok(noiseSuggestions(db, { now: NOW, minRuns: 5 }).some((x) => x.workflow_id === "wf-rare"), "5 runs qualify at minRuns 5");
    run("wf-two", "hk_2", benign("test")); run("wf-two", "hk_2", benign("test"));
    assert.ok(!noiseSuggestions(db, { now: NOW, minRuns: 1 }).some((x) => x.workflow_id === "wf-two"), "minRuns is never below 3");
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
