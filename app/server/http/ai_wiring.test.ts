// AI lane wiring (core): AI-7 output_schema on the ai step, AI-4 per-run cost ledger (run_costs), AI-6 explain routes.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin } from "../../tests/helpers.ts";
import { RoutedProvider } from "../ai/router.ts";
import type { AIProvider } from "../ai/provider.ts";

const replies = (texts: string[]): AIProvider & { calls: number } => {
  const p = { name: "script", calls: 0, async complete() { const t = texts[Math.min(p.calls, texts.length - 1)]!; p.calls++; return { text: t, model: "m1", provider: "script", usage: { input_tokens: 100, output_tokens: 20 } }; } };
  return p as never;
};
const SCHEMA = { type: "object", required: ["verdict", "score"], properties: { verdict: { type: "string", enum: ["benign", "malicious"] }, score: { type: "number" } } };

async function runOnce(ai: AIProvider, step: Record<string, unknown>) {
  const app = makeApp({ ai });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [step, { id: "after", type: "log", message: "v={{ steps.t.output.json.verdict }}" }] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"ip":"203.0.113.9"}'), authReason: "t", source: "t" });
  await app.engine.idle();
  const run = app.db.prepare("SELECT id,status,error FROM runs WHERE event_id=?").get(ev.event_id) as { id: string; status: string; error: string | null };
  return { app, hook, run, event: ev.event_id as string };
}

test("AI-7: output_schema validates the model's JSON, repairs once, and the value lands in steps.<id>.output.json", async () => {
  const ai = replies(['{"verdict":"maybe"}', '{"verdict":"malicious","score":0.9}']);
  const { app, run } = await runOnce(ai, { id: "t", type: "ai", instruction: "triage", input: "{{ event.body }}", output_schema: SCHEMA });
  assert.equal(run.status, "succeeded", String(run.error));
  assert.equal(ai.calls, 2, "one repair attempt");
  const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='t'").get(run.id) as { output_json: string }).output_json);
  assert.deepEqual(out.json, { verdict: "malicious", score: 0.9 });
  assert.equal(out.attempts, 2);
  assert.equal(out.untrusted, true);
});

test("AI-7: output that never satisfies the schema fails the run with ai_output_invalid (no downstream step runs)", async () => {
  const { app, run } = await runOnce(replies(['{"verdict":"maybe"}']), { id: "t", type: "ai", instruction: "triage", input: "{{ event.body }}", output_schema: SCHEMA });
  assert.equal(run.status, "failed");
  assert.match(String(run.error), /ai_output_invalid/);
  assert.equal(app.db.prepare("SELECT 1 FROM run_steps WHERE run_id=? AND step_id='after' AND status='succeeded'").get(run.id), undefined);
});

test("AI-7: a malformed output_schema is refused when the workflow is saved", () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  const r = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "t", type: "ai", instruction: "x", output_schema: { type: "banana" } }] });
  assert.equal(r.ok, false);
  assert.match(JSON.stringify(r), /output_schema/);
});

test("AI-4 + AI-6 over HTTP: model calls are costed per run; /runs/:id/explain and /events/:id/explain answer deterministically", async () => {
  const routed = new RoutedProvider([{ provider: replies(['{"verdict":"benign","score":0.1}']), price: { input_per_mtok: 3, output_per_mtok: 15 } }]);
  const { app, hook, run, event } = await runOnce(routed, { id: "t", type: "ai", instruction: "triage", input: "{{ event.body }}", output_schema: SCHEMA });
  assert.equal(run.status, "succeeded", String(run.error));
  const rows = app.db.prepare("SELECT run_id,provider,input_tokens,output_tokens,cost_usd FROM run_costs").all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ run_id: run.id, provider: "script", input_tokens: 100, output_tokens: 20, cost_usd: (100 * 3 + 20 * 15) / 1e6 }]);
  app.saveWorkflow({ id: "w2", name: "w2", trigger: { hook: hook.id, when: "event.body.ip == '10.0.0.1'" }, steps: [{ id: "l", type: "log", message: "x" }] });
  const admin = await startAdmin(app, "boot");
  try {
    const get = async (p: string) => { const r = await fetch(`${admin.url}${p}`, { headers: { authorization: "Bearer boot" } }); return { status: r.status, body: (await r.json()) as Record<string, unknown> }; };
    const costs = await get(`/api/runs/${run.id}/costs`);
    assert.equal(costs.status, 200);
    assert.equal(costs.body.input_tokens, 100);
    assert.equal((costs.body.calls as unknown[]).length, 1);
    const why = await get(`/api/runs/${run.id}/explain`);
    assert.equal(why.status, 200);
    assert.match(String(why.body.headline), /succeeded/i);
    assert.ok(Array.isArray(why.body.lines) && (why.body.lines as { cites: string[] }[]).every((l) => Array.isArray(l.cites)));
    const trig = await get(`/api/events/${event}/explain?workflow=w2`);
    assert.equal(trig.status, 200);
    assert.match(String(trig.body.headline), /^Not started/);
    assert.match(JSON.stringify(trig.body), /203\.0\.113\.9/, "cites the field value that made the condition false");
    assert.equal((await get(`/api/events/${event}/explain?workflow=nope`)).status, 404);
    assert.equal((await get(`/api/runs/run_00/explain`)).status, 404);
  } finally { await admin.close(); }
});

test("AI-5 over HTTP: a plain-language draft is saved DISABLED under a fresh id, never overwriting, from the hook's learned shape", async () => {
  const app = makeApp();
  const hook = app.createHook({ name: "h", auth: "none" });
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"alert":{"severity":"high","host":"web-1"}}'), authReason: "t", source: "t" });
  await app.engine.idle();
  const admin = await startAdmin(app, "boot");
  try {
    const post = async (body: unknown) => { const r = await fetch(`${admin.url}/api/ai/draft-workflow`, { method: "POST", headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: (await r.json()) as any }; };
    const a = await post({ text: "open a case when severity is high", hook_id: hook.id });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal(a.body.enabled, false);
    assert.equal(a.body.workflow.trigger.hook, hook.id);
    const b = await post({ text: "open a case when severity is high", hook_id: hook.id });
    assert.equal(b.status, 201);
    assert.notEqual(b.body.workflow.id, a.body.workflow.id, "same text, new id: the first draft is not overwritten");
    const rows = app.db.prepare("SELECT id, enabled FROM workflows ORDER BY id").all().map((r) => ({ ...r }));
    assert.deepEqual(rows.map((r) => r.enabled), [0, 0]);
    assert.equal((await post({ text: "x", hook_id: "hk_nope" })).status, 422);
    assert.equal((await post({ text: "", hook_id: hook.id })).status, 422);
  } finally { await admin.close(); }
});
