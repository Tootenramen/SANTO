// A 2xx can still say no. A pack states what an accepted reply looks like (`accepted_when`), judged against what was asked:
// an undo that is not accepted is failed and can be retried; any other call is marked unconfirmed without failing, because
// the change may have happened.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp, listen } from "../../tests/helpers.ts";

test("accepted_when sees the reply and the request, on the call and on its undo", async () => {
  let confirm = 1; // how many of the ids the stand-in confirms
  const mock = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ done: (JSON.parse(body) as { ids: string[] }).ids.slice(0, confirm) }));
    });
  });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  const action = (path: string, more: object) => ({ input_schema: { type: "object", required: ["ids"], properties: { ids: { type: "array", items: { type: "string" } } } },
    http: { method: "POST", url: `${mock.url}/${path}`, body: { ids: "{{ input.ids }}" } }, requires_approval: true, accepted_when: "len(output.body.done) == len(input.ids)", ...more });
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    hold: action("hold", { undo: { action: "release", input: { ids: "{{ input.ids }}" } } }), release: action("release", {}),
  } }));
  const app = makeApp({ packsDir: dir });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: "t.hold", input: { ids: "{{ event.body.ids }}" } }, { id: "after", type: "log", message: "went on" },
    ] }).errors, []);
    const contain = async (ids: string[]) => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ids })), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      return run;
    };
    const record = (run: string) => JSON.parse((app.db.prepare("SELECT input_json FROM run_steps WHERE run_id=? AND step_id='act'").get(run) as { input_json: string }).input_json) as { confirmed?: boolean };
    const unconfirmed = () => app.db.prepare("SELECT data_json FROM audit WHERE action='action.unconfirmed'").all().map((r) => (JSON.parse((r as { data_json: string }).data_json) as { run: string }).run);

    const partial = await contain(["a", "b"]);
    assert.equal(record(partial).confirmed, false);
    assert.deepEqual(unconfirmed(), [partial]);
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(partial) as { status: string }).status, "succeeded", "unconfirmed is not a failure");

    const short = await app.engine.rollbackRun(partial, "erin", "false positive");
    assert.equal(short.ok, false);
    assert.match(short.results![0]!.error ?? "", /^undo_not_accepted:/);
    confirm = 2;
    assert.equal((await app.engine.rollbackRun(partial, "erin", "again")).ok, true, "the unconfirmed change kept its undo, and it can be retried");
    assert.deepEqual(unconfirmed(), [partial], "the undo is judged by the rollback, not marked a second way");

    // Inside a loop or a parallel step the outer record carries the calls that were not confirmed, and only those.
    confirm = 1;
    for (const [id, step] of [
      ["each", { id: "act", type: "foreach", items: "{{ event.body.groups }}", do: { id: "one", type: "action", action: "t.hold", input: { ids: "{{ item }}" } } }],
      ["both", { id: "act", type: "parallel", branches: [{ id: "short", type: "action", action: "t.hold", input: { ids: "{{ event.body.groups[1] }}" } }, { id: "fine", type: "action", action: "t.hold", input: { ids: "{{ event.body.groups[0] }}" } }] }],
    ] as const) {
      assert.deepEqual(app.saveWorkflow({ id: "w", name: id, trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, step] }).errors, []);
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ groups: [["solo"], ["x", "y"]] })), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      const outer = record(run) as { requests?: { action: string; confirmed?: boolean; pack_sha256?: string; input: { ids: string[] } }[] };
      assert.deepEqual(outer.requests?.map((r) => [r.action, r.confirmed, typeof r.pack_sha256, r.input.ids]), [["t.hold", false, "string", ["x", "y"]]], id);
    }
    confirm = 2;

    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: "t.hold", input: { ids: "{{ event.body.ids }}" } }] }).errors, []);
    const full = await contain(["c", "d"]);
    assert.equal("confirmed" in record(full), false);
    assert.equal(unconfirmed().length, 3, "the first run and the two nested ones; not the confirmed call");
  } finally { await mock.close(); }
});
