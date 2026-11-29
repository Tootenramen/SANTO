// A loop's record carries the calls that were cut and the calls a pack did not confirm, 20 of each. Counted together,
// enough cut calls would crowd out the one that was never confirmed, and the step would read as sent. (core's own tests
// put the two kinds in separate loops, so they passed with one shared limit.)
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "./helpers.ts";

test("more than twenty cut calls do not push an unconfirmed one out of a loop's record", async () => {
  const mock = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: (JSON.parse(body) as { title: string }).title !== "refused" })); });
  });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "page.json"), JSON.stringify({ id: "page", name: "page", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    send: { clip: ["title"], accepted_when: "output.body.ok == true", input_schema: { type: "object", required: ["title"], properties: { title: { type: "string", maxLength: 10 } } },
      http: { method: "POST", url: `${mock.url}/page`, body: { title: "{{ input.title }}" } } },
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "send?" },
      { id: "all", type: "foreach", items: "{{ event.body.titles }}", concurrency: 1, max_items: 30, do: { id: "one", type: "action", action: "page.send", input: { title: "{{ item }}" } } },
    ] }).errors, []);
    // 22 titles too long for the limit, all accepted; then one short title the service does not confirm.
    const titles = [...Array.from({ length: 22 }, (_, i) => `a long title ${i}`), "refused"];
    const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ titles })), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    app.engine.decide((app.db.prepare("SELECT id FROM approvals").get() as { id: string }).id, "approved", "alice");
    await app.engine.idle();
    const row = app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='all'").get(rid) as { input_json: string };
    const notes = (JSON.parse(row.input_json) as { requests: { clipped?: string[]; confirmed?: boolean }[] }).requests;
    assert.equal(notes.filter((n) => n.confirmed === false).length, 1, "the unconfirmed call is listed");
    assert.equal(notes.filter((n) => n.clipped?.length).length, 20, "and the first twenty cuts");
  } finally { await mock.close(); }
});
