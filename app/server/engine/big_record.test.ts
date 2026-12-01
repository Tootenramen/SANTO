// A step record too large to keep is replaced by {truncated}. What was marked on its calls (not confirmed, text cut) must
// outlast that, or a long field from a sender turns "not confirmed" into a plain success on the run page.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../tests/helpers.ts";

type Note = { action?: string; confirmed?: boolean; pack_sha256?: string; clipped?: string[]; input?: unknown };

test("a record too large to keep still says which call was not confirmed and which text was cut", async () => {
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { res.setHeader("content-type", "application/json"); res.end('{"done":false}'); }); });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    note: { input_schema: { type: "object", required: ["text", "title"], properties: { text: { type: "string" }, title: { type: "string", maxLength: 20 } } }, clip: ["title"],
      http: { method: "POST", url: `${mock.url}/note`, body: { text: "{{ input.text }}", title: "{{ input.title }}" } }, requires_approval: true, accepted_when: "output.body.done == true" },
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    const call = (id: string) => ({ id, type: "action", action: "t.note", input: { text: "{{ event.body.text }}", title: "{{ event.body.title }}" } });
    for (const [name, step] of [["one call", call("act")], ["a loop", { id: "act", type: "foreach", items: "{{ event.body.items }}", do: call("one") }]] as const) {
      assert.deepEqual(app.saveWorkflow({ id: "w", name, trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, step] }).errors, []);
      const body = { text: "x".repeat(150_000), title: "a title longer than twenty characters", items: [1] };
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: name }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      const row = app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='act'").get(run) as { input_json: string };
      const rec = JSON.parse(row.input_json) as { truncated?: boolean; requests?: Note[] };
      if (name === "one call") assert.equal(rec.truncated, true, "the record was meant to be too large");
      assert.deepEqual(rec.requests?.map((r) => [r.action, r.confirmed, typeof r.pack_sha256, r.clipped, r.input]), [["t.note", false, "string", ["title"], undefined]], name);
      assert.ok(row.input_json.length < 2_000, name);
    }
  } finally { await mock.close(); }
});
