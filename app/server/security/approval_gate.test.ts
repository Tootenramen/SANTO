// "Nothing acts without you", from one side: whatever goes wrong while an approval is being PREPARED, nothing behind it is
// sent. The sender controls the size of a field the approval's message quotes, so the sender can make preparing it fail.
// A test marked `todo` is an OPEN GAP: it runs, it fails, and it does not turn the suite red. Whoever closes the gap removes
// the mark. Never remove a row to get green.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

/** One event through `approval` then a plain `http` POST to a loopback listener. Returns what was sent with nobody asked. */
async function run(approval: object, note: string, storedFlag = false): Promise<{ saved: boolean; sent: string[]; approvals: number; status?: string }> {
  const sent: string[] = [];
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { sent.push(`${req.method} ${req.url}`); res.end("{}"); }); });
  const app = makeApp({ dbPath: ":memory:" });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "Block {{ event.body.ip }}? {{ event.body.note }}", ...approval },
      { id: "act", type: "http", method: "POST", url: `${mock.url}/block`, body: "{{ event.body.ip }}" },
    ] });
    // Refusing to save such a workflow also closes the gap: then there is nothing to run.
    if (!saved.ok) return { saved: false, sent, approvals: 0 };
    // A workflow saved before saving refused the flag: written straight to the store, as an old install would hold it.
    if (storedFlag) assert.equal(app.db.prepare("UPDATE workflows SET json=json_set(json, '$.steps[0].continue_on_error', json('true')) WHERE id='w'").run().changes, 1);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ip: "198.51.100.7", note })), authReason: "test", source: "test" });
    await app.engine.idle();
    return { saved: true, sent, approvals: (app.db.prepare("SELECT COUNT(*) AS n FROM approvals").get() as { n: number }).n, status: (app.db.prepare("SELECT status FROM runs").get() as { status: string } | undefined)?.status };
  } finally { app.db.close(); await mock.close(); }
}

const TOO_LONG = "x".repeat(1_000_001); // past the template output limit, inside the default 1 MiB body limit

test("approval gate: control, a message that resolves parks the run and sends nothing", async () => {
  const r = await run({}, "short");
  assert.deepEqual([r.saved, r.sent, r.approvals], [true, [], 1]);
});

test("approval gate: an approval whose message cannot be built sends nothing", async () => {
  const r = await run({}, TOO_LONG);
  assert.deepEqual([r.saved, r.sent], [true, []]);
});

test("approval gate: saving continue_on_error on an approval is refused, or the run never gets past it", async () => {
  const r = await run({ continue_on_error: true }, TOO_LONG);
  assert.deepEqual(r.sent, []);
});

test("approval gate: a stored workflow that already has the flag stops at its failed approval", async () => {
  const r = await run({}, TOO_LONG, true);
  assert.deepEqual([r.saved, r.sent, r.status], [true, [], "failed"]);
});

test("approval gate: a stored workflow with the flag and a message that resolves still waits for a person", async () => {
  const r = await run({}, "short", true);
  assert.deepEqual([r.sent, r.approvals, r.status], [[], 1, "waiting_approval"]);
});
