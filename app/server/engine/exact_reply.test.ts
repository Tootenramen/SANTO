// A model can write a whole number too large to hold exactly. A plain `ai` step must keep its digits, as events do.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

test("a plain ai step keeps a large whole number in the model's reply as its digits", async () => {
  const ai = { name: "bare", complete: async () => ({ text: '```json\n{"user_id":12345678901234567891,"n":7}\n```', model: "m", provider: "bare" }) };
  const app = makeApp({ ai, sleep: async () => {} });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "act", type: "ai", instruction: "triage" }, { id: "say", type: "log", message: "id={{ steps.act.output.json.user_id }} n={{ steps.act.output.json.n }}" }] }).errors, []);
  const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const out = app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='say'").get(rid) as { output_json: string };
  assert.match(out.output_json, /id=12345678901234567891 n=7/);
});
