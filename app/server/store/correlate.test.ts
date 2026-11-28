// Case correlation: a `case` step with correlate {key, window_s} attaches repeats of the same key to the still-open case
// (event as evidence, run linked, severity raised but never lowered) instead of opening one case per alert.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

test("case correlation: one case per user per window, severity escalates, closed cases and other keys start fresh", async () => {
  let now = 1_800_000_000_000;
  const app = makeApp({ now: () => now });
  const hook = app.createHook({ name: "idp", auth: "none" });
  assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "c", type: "case", title: "Suspicious sign-in for {{ event.body.user }}", severity: "{{ event.body.sev }}", correlate: { key: "{{ event.body.user }}", window_s: 3600 } },
  ] }).ok, true);
  const fire = async (user: string, sev: string) => { const r = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ user, sev })), authReason: "t", source: "t" }).runs[0]!; await app.engine.idle(); now += 60_000; return JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=?").get(r) as { output_json: string }).output_json) as { case_id: string; correlated?: boolean; severity: string }; };
  const a = await fire("dana", "medium");
  const b = await fire("dana", "high");
  const c = await fire("erin", "low");
  assert.equal(b.case_id, a.case_id);
  assert.equal(b.correlated, true);
  assert.notEqual(c.case_id, a.case_id, "another key is another case");
  const row = () => app.db.prepare("SELECT severity FROM cases WHERE id=?").get(a.case_id) as { severity: string };
  assert.equal(row().severity, "high", "raised by the worse repeat");
  await fire("dana", "low");
  assert.equal(row().severity, "high", "never lowered");
  const ev = (app.db.prepare("SELECT COUNT(*) n FROM case_links WHERE case_id=? AND kind='evidence'").get(a.case_id) as { n: number }).n;
  assert.equal(ev, 3, "every repeat's event is evidence on the one case");
  assert.equal((app.db.prepare("SELECT COUNT(*) n FROM cases").get() as { n: number }).n, 2);
  app.cases.setStatus(a.case_id, "closed", "alice");
  const d = await fire("dana", "medium");
  assert.notEqual(d.case_id, a.case_id, "a closed case is not reopened by correlation");
  now += 3_700_000;
  const e = await fire("dana", "medium");
  assert.notEqual(e.case_id, d.case_id, "outside the window: a new case");
  const bad = app.saveWorkflow({ id: "x", name: "x", trigger: { hook: hook.id }, steps: [{ id: "c", type: "case", title: "t", correlate: { window_s: 5 } }] }) as { ok: boolean; errors: string[] };
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 2, JSON.stringify(bad.errors));
});
