// Statements that run on every heartbeat, approval step or correlated case must not read a whole table: runs, approvals
// and cases are never deleted, and these run on the listener's event loop.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import { computeMetrics } from "./metrics.ts";

const HOT = [
  "SELECT id FROM approvals WHERE status='pending' AND expires_at IS NOT NULL AND expires_at <= ?",
  "SELECT id, message, kind, requested_at, expires_at, preview_json FROM approvals WHERE run_id=? AND step_idx=? AND status='pending' ORDER BY requested_at DESC LIMIT 1",
  "SELECT id, step_idx, status, decided_by, note FROM approvals WHERE run_id=?",
  "SELECT COUNT(*) n FROM approvals WHERE status='pending'",
  "SELECT id, sla_due_at FROM cases WHERE status IN ('open','triage','in_progress') AND sla_due_at <= ? AND sla_breached_at IS NULL",
  "SELECT id FROM cases WHERE corr_key=? AND status IN ('open','triage','in_progress') AND created_at>? ORDER BY created_at DESC LIMIT 1",
  "SELECT id FROM cases WHERE event_id=? AND status != 'merged' ORDER BY created_at LIMIT 1",
  "SELECT id,workflow_id,status FROM runs WHERE event_id=?",
];

const NEWEST = [
  "SELECT id,workflow_id,event_id,status,error,created_at,finished_at FROM runs ORDER BY created_at DESC LIMIT ?",
  "SELECT * FROM cases ORDER BY created_at DESC LIMIT ?",
];

test("the newest-first lists walk an index and stop at their limit instead of sorting every row", () => {
  const { db } = makeApp();
  for (const q of NEWEST) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${q}`).all(1).map((r) => String((r as { detail: string }).detail));
    assert.ok(plan.some((d) => /USING (COVERING )?INDEX/.test(d)) && !plan.some((d) => /TEMP B-TREE/.test(d)), `${q} -> ${plan.join("; ")}`);
  }
});

test("hot lookups use an index", () => {
  const { db } = makeApp();
  for (const q of HOT) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${q}`).all(...(q.match(/\?/g) ?? []).map(() => 0)).map((r) => String((r as { detail: string }).detail));
    assert.ok(plan.some((d) => /^SEARCH .*USING (COVERING )?INDEX/.test(d)) && !plan.some((d) => /^SCAN (runs|approvals|cases)\b/.test(d)), `${q} -> ${plan.join("; ")}`);
  }
});

test("the report's run queries are answered from the index alone", () => {
  const { db } = makeApp();
  const asked: string[] = [];
  const spy = new Proxy(db, { get(t, k) { if (k !== "prepare") return Reflect.get(t, k); return (sql: string) => { asked.push(sql); return t.prepare(sql); }; } });
  db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,ctx_json,created_at,finished_at) VALUES('r1','w',1,'e','succeeded','{}',10,12)").run();
  assert.equal(computeMetrics(spy, 0, 100).workflows[0]!.p50_ms, 2);
  const runs = asked.filter((q) => /GROUP BY workflow_id|finished_at - created_at/.test(q));
  assert.equal(runs.length, 2, "control: both were seen");
  for (const q of runs) {
    const plan = db.prepare("EXPLAIN QUERY PLAN " + q).all(...(q.match(/[?]/g) ?? []).map(() => 0)).map((r) => String((r as { detail: string }).detail));
    assert.ok(plan.some((d) => /USING COVERING INDEX runs_report/.test(d)), `${q} -> ${plan.join("; ")}`);
  }
});
