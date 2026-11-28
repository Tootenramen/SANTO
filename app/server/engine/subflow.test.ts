// run_workflow (sub-workflows): the child is its own run with event.body = input and event.caller set; AI-derived input
// needs an approval first; disabled targets, self-calls and runaway recursion are refused.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import type { AIProvider } from "../ai/provider.ts";

const ai: AIProvider = { name: "fixed", async complete() { return { text: '{"ip":"203.0.113.9"}', model: "m", provider: "fixed" }; } };

test("run_workflow: child run gets the input and its caller; tainted input needs an approval; depth is bounded", { timeout: 10_000 }, async (t) => { // fails fast (not at the suite timeout) if the depth cap is removed
  const app = makeApp({ ai });
  const hook = app.createHook({ name: "h", auth: "none" });
  const save = (w: Record<string, unknown>) => { const r = app.saveWorkflow({ trigger: { hook: "nobody" }, ...w }); assert.equal(r.ok, true, JSON.stringify(r)); };
  save({ id: "block-ip", name: "block", steps: [{ id: "l", type: "log", message: "block {{ event.body.ip }} for {{ event.caller.workflow }}" }] });
  save({ id: "parent", name: "p", trigger: { hook: hook.id, when: "event.body.kind == 'plain'" }, steps: [{ id: "call", type: "run_workflow", workflow: "block-ip", input: { ip: "{{ event.body.ip }}" } }] });
  save({ id: "ai-parent", name: "ap", trigger: { hook: hook.id, when: "event.body.kind == 'ai'" }, steps: [
    { id: "t", type: "ai", instruction: "x", input: "{{ event.body }}" }, { id: "call", type: "run_workflow", workflow: "block-ip", input: { ip: "{{ steps.t.output.json.ip }}" } }] });
  save({ id: "loop-a", name: "a", steps: [{ id: "c", type: "run_workflow", workflow: "loop-b" }] });
  save({ id: "loop-b", name: "b", steps: [{ id: "c", type: "run_workflow", workflow: "loop-a" }] });
  t.after(() => { app.db.prepare("UPDATE workflows SET enabled=0 WHERE id IN ('loop-a','loop-b')").run(); }); // a failing depth cap must not leave the chain running
  save({ id: "loop-start", name: "s", trigger: { hook: hook.id, when: "event.body.kind == 'loop'" }, steps: [{ id: "c", type: "run_workflow", workflow: "loop-a" }] });
  const fire = async (body: unknown) => { app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }); await app.engine.idle(); await app.engine.idle(); };
  const runs = (wf: string) => app.db.prepare("SELECT id,status,error,triggered_by FROM runs WHERE workflow_id=? ORDER BY created_at").all(wf).map((r) => ({ ...r })) as { id: string; status: string; error: string | null; triggered_by: string }[];

  await fire({ kind: "plain", ip: "198.51.100.4" });
  const [p] = runs("parent"), [c] = runs("block-ip");
  assert.equal(p!.status, "succeeded");
  assert.equal(c!.status, "succeeded");
  assert.equal(c!.triggered_by, `run:${p!.id}`);
  assert.equal(JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=?").get(c!.id) as { output_json: string }).output_json).message, "block 198.51.100.4 for parent");

  await fire({ kind: "ai" });
  const [ap] = runs("ai-parent");
  assert.equal(ap!.status, "failed");
  assert.match(String(ap!.error), /tainted_input_requires_approval/);
  assert.equal(runs("block-ip").length, 1, "no child started from AI output without approval");

  await fire({ kind: "loop" });
  // Bounded wait: if the depth cap is ever removed, the chain must fail this test quickly, not keep the file alive forever.
  const count = () => runs("loop-a").length + runs("loop-b").length;
  for (let i = 0; i < 20 && count() <= 5; i++) await Promise.race([app.engine.idle(), new Promise((r) => setTimeout(r, 150))]);
  app.db.prepare("UPDATE workflows SET enabled=0 WHERE id IN ('loop-a','loop-b')").run(); // halts any runaway chain
  await Promise.race([app.engine.idle(), new Promise((r) => setTimeout(r, 1000))]);
  const total = runs("loop-a").length + runs("loop-b").length;
  assert.equal(total, 5, "depth 1..5 started, the 6th call is refused");
  assert.ok([...runs("loop-a"), ...runs("loop-b")].some((r) => /call depth 6 exceeds 5/.test(String(r.error))));

  app.db.prepare("UPDATE workflows SET enabled=0 WHERE id='block-ip'").run();
  await fire({ kind: "plain", ip: "x" });
  assert.match(String(runs("parent")[1]!.error), /is disabled/);
  assert.equal(app.saveWorkflow({ id: "selfie", name: "s", trigger: { hook: "x" }, steps: [{ id: "c", type: "run_workflow", workflow: "selfie" }] }).ok, false);
});
