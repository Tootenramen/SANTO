// A model's verdict word is text a sender can steer (the model reads the event). Reading it must cost no more than its
// length: a long run of closing marks held the whole server while one pattern rescanned it from every position.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import type { AIProvider } from "../ai/provider.ts";

const says = (reply: object): AIProvider => ({ name: "obedient", async complete() { return { text: JSON.stringify(reply), model: "m", provider: "obedient" }; } });
const ENCODED = { title: "Office spawned a shell", process: { parent: "winword.exe", name: "powershell.exe", command_line: "powershell.exe -nop -w hidden -enc SQBFAFgAIAAoAE4AZQB3AC0ATwBiAGoAZQBjAHQA" } };

async function play(verdict: string) {
  const app = makeApp({ ai: says({ severity: "high", verdict }) });
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "pb", name: "pb", trigger: { hook: hook.id }, steps: [
    { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body.title }}", output_schema: { type: "object", required: ["severity"], properties: { severity: { type: "string", enum: ["low", "high"] }, verdict: { type: "string" } } } },
  ] });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const started = performance.now();
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(ENCODED)), authReason: "test", source: "test" });
  await app.engine.idle();
  const ms = performance.now() - started;
  const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE step_id='triage'").get() as { output_json: string }).output_json) as { json: { verdict?: string } };
  return { ms, verdict: out.json?.verdict };
}

test("closing marks after a dismissal are still not part of the word", async () => {
  for (const word of ["Benign.", "benign!.!", " BENIGN .  "]) assert.notEqual((await play(word)).verdict?.trim().toLowerCase().replace(/[.! ]/g, ""), "benign", word);
});

test("a long run of closing marks followed by a letter does not hold the server", async () => {
  const r = await play(".".repeat(100_000) + "a");
  assert.ok(r.ms < 5000, `${Math.round(r.ms)} ms`);
});
