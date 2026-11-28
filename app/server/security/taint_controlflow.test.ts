// Control-flow taint (security lane). AI output must not decide, without a later human approval, whether an outbound action
// fires: not through a direct `when`, and not indirectly through another step's status (skipped / failed / succeeded).
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import type { FetchResult } from "./ssrf.ts";
import type { AIProvider } from "../ai/provider.ts";

const ai: AIProvider = { name: "spy", async complete() { return { text: '{"verdict":"isolate","n":0}', model: "m", provider: "spy" }; } };
const TRIAGE = { id: "triage", type: "ai", instruction: "x", input: "{{ event.body }}" };
const ACT = (when: string) => ({ id: "act", type: "http", method: "POST", url: "https://example.org/isolate", body: { host: "static" }, when });

async function runWith(steps: unknown[]) {
  const sent: string[] = [];
  const fetcher = async (url: string): Promise<FetchResult> => { sent.push(url); return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; };
  const app = makeApp({ ai, fetcher: fetcher as never });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps });
  assert.deepEqual(saved.errors, []);
  const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  return { run: { ...(app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null }) }, sent };
}

test("control-flow taint: AI output cannot gate an outbound action directly or through another step's status", async () => {
  const cases: [string, unknown[]][] = [
    ["direct when", [TRIAGE, ACT('steps.triage.output.json.verdict == "isolate"')]],
    ["via a skipped step", [TRIAGE, { id: "gate", type: "log", message: "x", when: 'steps.triage.output.json.verdict != "isolate"' }, ACT('steps.gate.status == "skipped"')]],
    ["via a succeeded step", [TRIAGE, { id: "gate", type: "log", message: "x", when: 'steps.triage.output.json.verdict == "isolate"' }, ACT('steps.gate.status == "succeeded"')]],
    ["via a failed step", [TRIAGE, { id: "gate", type: "http", url: "https://example.org/{{ steps.triage.output.json.n }}", continue_on_error: true, when: "steps.triage.output.json.n == 1" },
      { id: "gate2", type: "set", vars: { a: 1 }, when: 'steps.triage.output.json.verdict == "isolate"' }, ACT('steps.gate2.status == "succeeded"')]],
  ];
  const results: Record<string, string> = {};
  for (const [name, steps] of cases) {
    const r = await runWith(steps);
    results[name] = r.sent.includes("https://example.org/isolate") ? "ACTION SENT" : `blocked (${r.run.status}: ${(r.run.error ?? "").split(":")[1] ?? r.run.error})`;
  }
  assert.deepEqual(Object.entries(results).filter(([, v]) => v === "ACTION SENT"), [], JSON.stringify(results, null, 1));
});

test("control-flow taint: the same gates work after a human approval that follows the AI step", async () => {
  const r = await runWith([TRIAGE, { id: "gate", type: "log", message: "x", when: 'steps.triage.output.json.verdict != "isolate"' }, { id: "ok", type: "approval", message: "isolate?" }, ACT('steps.gate.status == "skipped"')]);
  assert.equal(r.run.status, "waiting_approval");
  assert.equal(r.sent.length, 0);
});
