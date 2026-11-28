// CORE-5 proof: case lifecycle, assignment, SLA from severity, evidence pinned by event hash, links, merge, timeline + audit.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import { SLA_MS, CaseError } from "./cases.ts";

test("pinned SLA by severity", () => {
  assert.deepEqual(SLA_MS, { critical: 14_400_000, high: 86_400_000, medium: 259_200_000, low: 604_800_000 });
});

test("cases: a workflow opens a case with evidence by hash; humans triage, assign, comment, resolve; SLA breach; merge", async () => {
  let clock = 1_800_000_000_000;
  const app = makeApp({ now: () => clock });
  const hook = app.createHook({ name: "h", auth: "none" });
  app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "c", type: "case", title: "Alert {{ event.body.n }}", severity: "{{ event.body.sev }}", tags: ["auto"] }] });
  const fire = async (n: number, sev: string) => { const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ n, sev })), authReason: "t", source: "t" }); await app.engine.idle(); return r; };
  const e1 = await fire(1, "critical");
  const e2 = await fire(2, "low");
  const [c1, c2] = (app.db.prepare("SELECT id FROM cases ORDER BY created_at, title").all() as { id: string }[]).map((r) => r.id) as [string, string];
  const k1 = app.cases.get(c1);
  assert.equal(k1.status, "open");
  assert.equal(k1.sla_due_at, clock + 4 * 3600_000);
  const sha = (app.db.prepare("SELECT body_sha256 FROM events WHERE id=?").get(e1.event_id) as { body_sha256: string }).body_sha256;
  assert.deepEqual(k1.links.find((l) => l.kind === "evidence"), { kind: "evidence", ref: e1.event_id, sha256: sha, note: "triggering event", at: clock });
  assert.ok(k1.links.some((l) => l.kind === "run" && l.ref === e1.runs[0]));

  app.cases.setStatus(c1, "triage", "alice");
  app.cases.assign(c1, "bob", "alice");
  app.cases.comment(c1, "looks like a real intrusion", "bob");
  assert.throws(() => app.cases.setStatus(c1, "open", "bob"), (e: CaseError) => e.code === "transition");
  assert.throws(() => app.cases.comment(c1, "   ", "bob"), /empty comment/);
  assert.throws(() => app.cases.setStatus(c1, "merged", "bob"), /status must be one of/);

  clock += 4 * 3600_000 + 1;
  assert.deepEqual(app.tick().sla_breached, [c1], "the critical case breached; the low one did not");
  assert.deepEqual(app.tick().sla_breached, [], "a breach is recorded once");

  app.cases.merge(c2, c1, "bob");
  const merged = app.cases.get(c2);
  assert.equal(merged.status, "merged");
  assert.equal(merged.merged_into, c1);
  assert.throws(() => app.cases.comment(c2, "x", "bob"), /was merged/);
  const k1b = app.cases.get(c1);
  assert.equal(k1b.severity, "critical", "the higher severity wins");
  assert.ok(k1b.links.some((l) => l.kind === "evidence" && l.ref === e2.event_id), "evidence moved over");
  app.cases.setStatus(c1, "resolved", "bob", "contained");
  assert.deepEqual(app.cases.get(c1).timeline.map((t) => `${t.kind}:${t.actor}`),
    ["created:engine", "evidence:engine", "status:alice", "assigned:alice", "comment:bob", "sla_breached:engine", "absorbed:bob", "status:bob"]);
  assert.throws(() => app.cases.merge(c1, c1, "bob"), /itself/);
  assert.throws(() => app.cases.addEvidence(c1, "evt_nope", "bob"), /no event/);
  assert.ok((app.db.prepare("SELECT COUNT(*) n FROM audit WHERE action LIKE 'case.%'").get() as { n: number }).n >= 10);
  assert.equal(app.audit.verify().ok, true);
});

test("F19 queue: live SLA clocks, ordering, assignee filter; escalate raises severity, re-arms SLA, needs a reason, is human-only", () => {
  let clock = 1_800_000_000_000;
  const app = makeApp({ now: () => clock });
  const low = app.cases.create({ title: "low one", severity: "low", actor: "sys" });
  const crit = app.cases.create({ title: "crit one", severity: "critical", actor: "sys" });
  const med = app.cases.create({ title: "med one", severity: "medium", actor: "sys" });
  app.cases.assign(med, "bob", "alice");
  let q = app.cases.queue();
  assert.equal(q.length, 3);
  assert.equal(q[0]!.id, crit, "soonest due first");
  assert.equal(q[0]!.sla_remaining_ms, 4 * 3600_000);
  assert.deepEqual(app.cases.queue({ assignee: "bob" }).map((c) => c.id), [med]);
  assert.equal(app.cases.queue({ assignee: "none" }).length, 2);

  clock += 3 * 3600_000 + 1; // 3h of the critical 4h window gone: under a quarter left
  q = app.cases.queue();
  assert.equal(q.find((c) => c.id === crit)!.sla_state, "at_risk");
  assert.equal(q.find((c) => c.id === low)!.sla_state, "ok");
  clock += 3600_000;
  app.tick();
  q = app.cases.queue();
  assert.equal(q[0]!.id, crit);
  assert.equal(q[0]!.sla_state, "breached");
  assert.ok(q[0]!.sla_remaining_ms! < 0);

  // escalate: low -> medium, SLA only ever tightens, optional handoff, reason mandatory, audited
  const before = app.cases.get(low);
  assert.throws(() => app.cases.escalate(low, "alice", { reason: "  " }), (e: CaseError) => e.code === "invalid");
  app.cases.escalate(low, "alice", { to: "carol", reason: "customer impact" });
  const after = app.cases.get(low);
  assert.equal(after.severity, "medium");
  assert.equal(after.assignee, "carol");
  assert.ok(after.sla_due_at! < before.sla_due_at!, "medium window is shorter than low");
  assert.equal(after.timeline.at(-1)!.kind, "escalated");
  assert.equal(after.timeline.at(-1)!.actor, "alice");
  app.cases.escalate(crit, "alice", { reason: "again" });
  assert.equal(app.cases.get(crit).severity, "critical", "cannot go above critical");
  app.cases.setStatus(low, "resolved", "alice");
  assert.throws(() => app.cases.escalate(low, "alice", { reason: "x" }), (e: CaseError) => e.code === "transition");
  assert.equal(app.cases.queue().some((c) => c.id === low), false, "resolved leaves the queue");
});
