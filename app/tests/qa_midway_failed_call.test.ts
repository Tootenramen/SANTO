// An approved loop whose first call FAILED (a 500 does not say the call did nothing) must not be asked about again when a
// later request changes: approving would run the loop from the start and send that first call a second time.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "./helpers.ts";

test("a call that failed counts as gone out: the loop is not asked about again", async () => {
  const seen: string[] = [];
  let app: ReturnType<typeof makeApp> | undefined;
  app = makeApp({ fetcher: async (_url: unknown, init: { body?: unknown }) => {
    seen.push((JSON.parse(String(init.body)) as { host: string }).host);
    if (seen.length > 1) return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false };
    app!.secrets.set("KEY", "fake-rotated-secret-0000000002");
    return { status: 500, headers: {}, body: Buffer.from("no"), truncated: false };
  } } as never);
  try {
    app.secrets.set("KEY", "fake-first-secret-00000000001");
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "go?" },
      { id: "each", type: "foreach", items: "{{ event.body.hosts }}", do: { id: "one", type: "http", method: "POST", url: "https://edr.example.com/x", continue_on_error: true, headers: { authorization: "Bearer {{ secrets.KEY }}" }, body: { host: "{{ item }}" } } },
    ] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"hosts":["a","b"]}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const pending = () => app!.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").all(run) as { id: string }[];
    for (let i = 0; i < 4 && pending().length; i++) { app.engine.decide(pending()[0]!.id, "approved", "dana"); await app.engine.idle(); }
    assert.deepEqual(seen, ["a"]);
    const row = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as { status: string; error: string };
    assert.equal(row.status, "failed");
    assert.match(row.error, /^each: changed_midway: /);
  } finally { app.db.close(); }
});

// The same for `parallel`: the branch that went out got a 500 and the step goes on past it.
test("a parallel branch that failed counts as gone out: the step is not asked about again", async () => {
  const seen: string[] = [];
  let app: ReturnType<typeof makeApp> | undefined;
  let armed = false;
  app = makeApp({
    fetcher: async (url: unknown) => { seen.push(new URL(String(url)).pathname); return { status: 500, headers: {}, body: Buffer.from("no"), truncated: false }; },
    ai: { name: "fake", complete: async () => {
      if (armed) { armed = false; app!.secrets.set("KEY", "fake-rotated-secret-0000000002"); }
      await new Promise((r) => setTimeout(r, 20));
      return { text: "{}", model: "fake", input_tokens: 1, output_tokens: 1 };
    } },
  } as never);
  try {
    app.secrets.set("KEY", "fake-first-secret-00000000001");
    const hook = app.createHook({ name: "h", auth: "none" });
    const send = (id: string, headers: Record<string, string>) => ({ id, type: "http", method: "POST", url: `https://edr.example.com/${id}`, continue_on_error: true, headers, body: { a: 1 } });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" },
      { id: "both", type: "parallel", branches: [send("plain", {}), send("signed", { authorization: "Bearer {{ secrets.KEY }}" }), { id: "note", type: "ai", instruction: "say nothing" }] }] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const pending = () => app!.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").all(run) as { id: string }[];
    armed = true;
    for (let i = 0; i < 4 && pending().length; i++) { app.engine.decide(pending()[0]!.id, "approved", "dana"); await app.engine.idle(); }
    assert.equal(armed, false, "the secret was rotated");
    assert.deepEqual(seen, ["/plain"]);
    const row = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as { status: string; error: string };
    assert.equal(row.status, "failed");
    assert.match(row.error, /^both: changed_midway: /);
  } finally { app.db.close(); }
});
