// The run list says which runs made a call whose reply did not pass the pack's own rule: such a run can end "succeeded",
// and its row would otherwise read as done. What a sender writes in an event cannot raise or lower the mark.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen, startAdmin } from "../../tests/helpers.ts";

test("GET /api/runs and one run say whether a reply left a call unconfirmed", async () => {
  const mock = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ done: (JSON.parse(body) as { host: string }).host === "ok" })); });
  });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    note: { input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" }, extra: { type: "object" } } },
      http: { method: "POST", url: `${mock.url}/note`, body: { host: "{{ input.host }}" } }, accepted_when: "output.body.done == true" },
  } }));
  const app = makeApp({ packsDir: dir });
  const admin = await startAdmin(app, "tok");
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "each", type: "foreach", items: "{{ event.body.hosts }}", do: { id: "one", type: "action", action: "t.note", input: { host: "{{ item }}", extra: "{{ event.body.extra }}" } } },
    ] }).errors, []);
    const send = async (body: unknown) => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      return run;
    };
    const doubtful = await send({ hosts: ["ok", "no"], extra: {} });
    const fine = await send({ hosts: ["ok"], extra: { confirmed: false, unconfirmed: true } });
    const get = async (path: string) => (await (await fetch(`${admin.url}${path}`, { headers: { authorization: "Bearer tok" } })).json()) as unknown;
    type Row = { id: string; status: string; unconfirmed: unknown };
    for (const path of ["/api/runs", "/api/runs?status=succeeded"]) {
      const rows = (await get(path)) as Row[];
      assert.deepEqual([doubtful, fine].map((id) => { const r = rows.find((x) => x.id === id)!; return [r.status, r.unconfirmed]; }), [["succeeded", true], ["succeeded", false]], path);
    }
    // The filter is asked of every run, so a newer clean one does not hide an older doubtful one behind the limit.
    for (const path of ["/api/runs?unconfirmed=1&limit=1", "/api/runs?unconfirmed=1&status=succeeded"]) assert.deepEqual(((await get(path)) as Row[]).map((r) => r.id), [doubtful], path);
    assert.deepEqual(await get("/api/runs?unconfirmed=1&status=failed"), []);
    const plan = app.db.prepare("EXPLAIN QUERY PLAN SELECT id FROM runs WHERE unconfirmed=1 ORDER BY created_at DESC LIMIT ?").all(10) as { detail: string }[];
    assert.match(plan.map((p) => p.detail).join(" "), /runs_doubtful/);
    assert.equal(((await get(`/api/runs/${doubtful}`)) as Row).unconfirmed, true);
    assert.equal(((await get(`/api/runs/${fine}`)) as Row).unconfirmed, false);
    // An event's own list of runs says it too.
    for (const [run, want] of [[doubtful, true], [fine, false]] as const) {
      const event = ((await get(`/api/runs/${run}`)) as { event_id: string }).event_id;
      assert.deepEqual(((await get(`/api/events/${event}`)) as { runs: Row[] }).runs.map((r) => [r.id, r.unconfirmed]), [[run, want]]);
    }
  } finally { await admin.close(); await mock.close(); }
});
