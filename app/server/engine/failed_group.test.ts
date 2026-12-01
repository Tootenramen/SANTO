// A loop or a parallel step that fails: nothing more is sent once it has failed, and what was marked on the calls it did
// send (not confirmed, text cut) stays on the failed step's record.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../tests/helpers.ts";

type Rec = { requests?: { action?: string; confirmed?: boolean; clipped?: string[] }[] };

function pack(url: string, port: number): string {
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${port}`], actions: {
    note: { input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" } } },
      http: { method: "POST", url: `${url}/note`, body: { host: "{{ input.host }}" } }, requires_approval: true, accepted_when: "output.body.done == true" },
  } }));
  return dir;
}

/** The mock answers "bad" with a 500 at once and everything else, slowly, with a reply the pack does not accept. */
async function mockService(seen: string[]) {
  return listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const host = (JSON.parse(body) as { host: string }).host;
      seen.push(host);
      if (host === "bad") { res.statusCode = 500; res.end("no"); return; }
      setTimeout(() => { res.setHeader("content-type", "application/json"); res.end('{"done":false}'); }, 60);
    });
  });
}

async function runOnce(app: ReturnType<typeof makeApp>, hookId: string, body: unknown) {
  const rid = app.ingress.ingest(app.ingress.hook(hookId)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(rid) as { id: string }).id, "approved", "dana");
  await app.engine.idle();
  return rid;
}

const call = (id: string, host: string) => ({ id, type: "action", action: "t.note", input: { host } });
const GROUPS = {
  "a loop": { id: "act", type: "foreach", items: "{{ event.body.hosts }}", concurrency: 1, do: call("one", "{{ item }}") },
  "a parallel step": { id: "act", type: "parallel", branches: [call("a", "first"), call("b", "bad")] },
};

for (const [name, step] of Object.entries(GROUPS)) for (const carryOn of [false, true]) {
  test(`${name} that fails keeps the "not confirmed" mark of what it sent (continue_on_error ${carryOn})`, async () => {
    const seen: string[] = [];
    const mock = await mockService(seen);
    const app = makeApp({ packsDir: pack(mock.url, mock.port) });
    try {
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name, trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, { ...step, continue_on_error: carryOn }] }).errors, []);
      const rid = await runOnce(app, hook.id, { hosts: ["first", "bad"] });
      assert.deepEqual([...seen].sort(), ["bad", "first"]);
      const row = app.db.prepare("SELECT status, input_json FROM run_steps WHERE run_id=? AND step_id='act'").get(rid) as { status: string; input_json: string };
      assert.equal(row.status, "failed");
      assert.deepEqual((JSON.parse(row.input_json) as Rec | null)?.requests?.map((r) => [r.action, r.confirmed]), [["t.note", false]]);
    } finally { await mock.close(); }
  });
}

test("once a loop has failed it takes no more items, and it is recorded only when the calls in flight have answered", async () => {
  const seen: string[] = [];
  const mock = await mockService(seen);
  const app = makeApp({ packsDir: pack(mock.url, mock.port) });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, { ...GROUPS["a loop"], concurrency: 3 }] }).errors, []);
    const rid = await runOnce(app, hook.id, { hosts: ["slow-1", "bad", "slow-2", "later-1", "later-2", "later-3", "later-4", "later-5", "later-6"] });
    await new Promise((r) => setTimeout(r, 600)); // long enough for a worker left running to have gone through the list
    assert.deepEqual([...seen].sort(), ["bad", "slow-1", "slow-2"]);
    const row = app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='act'").get(rid) as { input_json: string };
    assert.deepEqual((JSON.parse(row.input_json) as Rec).requests?.map((r) => r.confirmed), [false, false]);
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(rid) as { status: string }).status, "failed");
  } finally { await mock.close(); }
});
