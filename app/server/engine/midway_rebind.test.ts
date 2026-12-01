// An approved loop whose request changes after some of its calls have gone out (here: the secret it signs with is rotated
// while it runs) must not ask for approval again: approving would run it from the start and send those calls a second
// time. It stops there, sends nothing more, and says why. A change found before anything was sent still asks again.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

type Row = { status: string; error: string | null };

for (const rotate of ["during the first call", "before the approval"] as const) {
  test(`a secret rotated ${rotate} never makes an approved loop send a call twice`, async () => {
    const seen: string[] = [];
    let app: ReturnType<typeof makeApp> | undefined;
    app = makeApp({ fetcher: async (_url: unknown, init: { body?: unknown }) => {
      seen.push((JSON.parse(String(init.body)) as { host: string }).host);
      if (rotate === "during the first call" && seen.length === 1) app!.secrets.set("KEY", "fake-rotated-secret-0000000002");
      return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false };
    } } as never);
    app.secrets.set("KEY", "fake-first-secret-00000000001");
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "go?" },
      { id: "each", type: "foreach", items: "{{ event.body.hosts }}", do: { id: "one", type: "http", method: "POST", url: "https://edr.example.com/x", headers: { authorization: "Bearer {{ secrets.KEY }}" }, body: { host: "{{ item }}" } } },
    ] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"hosts":["a","b","c"]}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const pending = () => app!.db.prepare("SELECT id, kind FROM approvals WHERE run_id=? AND status='pending'").all(run) as { id: string; kind: string }[];
    const approve = async () => { app!.engine.decide(pending()[0]!.id, "approved", "dana"); await app!.engine.idle(); };
    if (rotate === "before the approval") app.secrets.set("KEY", "fake-rotated-secret-0000000002");
    await approve();
    const row = () => app!.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as Row;
    if (rotate === "before the approval") {
      assert.deepEqual([seen, pending().map((a) => a.kind), row().status], [[], ["rebind"], "waiting_approval"], "nothing sent yet, so it asks again");
      await approve();
      assert.deepEqual([seen, row().status], [["a", "b", "c"], "succeeded"]);
      return;
    }
    // Whatever is waiting is approved, as a person would: the first call must still have gone out once.
    for (let i = 0; i < 4 && pending().length; i++) await approve();
    assert.deepEqual(seen, ["a"]);
    assert.equal(row().status, "failed");
    assert.match(row().error ?? "", /^each: changed_midway: .*after some of this step's calls had gone out/);
    const step = app.db.prepare("SELECT status FROM run_steps WHERE run_id=? AND step_id='each'").get(run) as { status: string };
    assert.equal(step.status, "failed");
  });
}

// The same for `parallel`. Before the step runs for real, the engine goes through it once without sending; an `ai` branch
// makes that pass wait for a model. A secret rotated during that wait is not seen by it: the real run sends the branches
// that did not change and only then finds the one that did.
for (const changed of ["one branch of several", "the only branch that sends"] as const) {
  test(`a secret rotated while parallel's pre-check waits for a model never sends a branch twice: ${changed}`, async () => {
    const seen: string[] = [];
    let app: ReturnType<typeof makeApp> | undefined;
    let armed = false;
    app = makeApp({
      fetcher: async (url: unknown) => { seen.push(new URL(String(url)).pathname); return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; },
      ai: { name: "fake", complete: async () => {
        // Armed by the approval, so the preview shown to the approver is made with the first secret.
        if (armed) { armed = false; app!.secrets.set("KEY", "fake-rotated-secret-0000000002"); }
        await new Promise((r) => setTimeout(r, 20));
        return { text: "{}", model: "fake", input_tokens: 1, output_tokens: 1 };
      } },
    } as never);
    app.secrets.set("KEY", "fake-first-secret-00000000001");
    const hook = app.createHook({ name: "h", auth: "none" });
    const send = (id: string, headers: Record<string, string>) => ({ id, type: "http", method: "POST", url: `https://edr.example.com/${id}`, headers, body: { host: "{{ event.body.host }}" } });
    const signed = send("signed", { authorization: "Bearer {{ secrets.KEY }}" });
    const note = { id: "note", type: "ai", instruction: "say nothing" };
    const branches = changed === "one branch of several" ? [send("plain", {}), signed, note] : [signed, note];
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, { id: "both", type: "parallel", branches }] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"host":"a"}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const pending = () => app!.db.prepare("SELECT id, kind FROM approvals WHERE run_id=? AND status='pending'").all(run) as { id: string; kind: string }[];
    const row = () => app!.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as Row;
    armed = true;
    // Whatever is waiting is approved, as a person would.
    for (let i = 0; i < 4 && pending().length; i++) { app.engine.decide(pending()[0]!.id, "approved", "dana"); await app.engine.idle(); }
    assert.equal(armed, false, "the secret was rotated");
    if (changed === "one branch of several") {
      assert.deepEqual(seen, ["/plain"]);
      assert.equal(row().status, "failed");
      assert.match(row().error ?? "", /^both: changed_midway: /);
    } else {
      // Nothing that sends had gone out when the change was found, so it is asked again and then sent once.
      assert.deepEqual([seen, row().status], [["/signed"], "succeeded"]);
    }
  });
}
