// An approved `parallel` step must not send a call twice. Before it runs for real, the engine goes through it once without
// sending (precheckGroup). An `ai` branch makes that pass wait for a model. A secret changed during the wait is not seen
// by the pass: the real run sends the branches that are unchanged, then stops at the changed one and asks again, and
// approving runs the step from the start. a23c36a closed this for `foreach`, 888e21d for `parallel`.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

test("a secret rotated while the pre-check waits for a model never makes an approved parallel step send a call twice", async () => {
  const seen: string[] = [];
  let app: ReturnType<typeof makeApp> | undefined;
  let asked = 0;
  app = makeApp({
    fetcher: async (url: unknown) => { seen.push(new URL(String(url)).pathname); return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; },
    ai: { name: "fake", complete: async () => {
      // Call 1 builds the approval card's preview. Call 2 is the pre-check, after the approval.
      if (++asked === 2) app!.secrets.set("KEY", "fake-rotated-secret-0000000002");
      await new Promise((r) => setTimeout(r, 20));
      return { text: "{}", model: "fake", input_tokens: 1, output_tokens: 1 };
    } },
  } as never);
  app.secrets.set("KEY", "fake-first-secret-00000000001");
  const hook = app.createHook({ name: "h", auth: "none" });
  const send = (id: string, headers: Record<string, string>) => ({ id, type: "http", method: "POST", url: `https://edr.example.com/${id}`, headers, body: { host: "{{ event.body.host }}" } });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "ask", type: "approval", message: "go?" },
    { id: "both", type: "parallel", branches: [send("plain", {}), send("signed", { authorization: "Bearer {{ secrets.KEY }}" }), { id: "note", type: "ai", instruction: "say nothing" }] },
  ] }).errors, []);
  const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"host":"a"}'), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const pending = () => app!.db.prepare("SELECT id, kind FROM approvals WHERE run_id=? AND status='pending'").all(run) as { id: string; kind: string }[];
  // Whatever is waiting is approved, as a person would.
  for (let i = 0; i < 4 && pending().length; i++) { app.engine.decide(pending()[0]!.id, "approved", "dana"); await app.engine.idle(); }
  const row = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as { status: string; error: string | null };
  console.log("sent:", seen.join(" "), "| run:", row.status, row.error ?? "", "| model calls:", asked);
  assert.equal(seen.filter((p) => p === "/plain").length, 1, "the unchanged branch went out once");
});
