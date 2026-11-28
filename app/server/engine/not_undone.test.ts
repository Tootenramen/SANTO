// A rollback must never read as "everything is back": what the run changed that has no undo is named, on the run itself and
// in the rollback's answer.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { makeApp, listen, startAdmin } from "../../tests/helpers.ts";
import type { Pack } from "../packs/packs.ts";

const PACKS = join(import.meta.dirname, "..", "..", "packs");

test("changes with no undo are listed; reads, undoable actions, failed requests and the undo itself are not", async () => {
  const okta = JSON.parse(readFileSync(join(PACKS, "okta.json"), "utf8")) as Pack;
  const seen: string[] = [];
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => {
    seen.push(`${req.method} ${req.url}`);
    res.writeHead(req.url === "/hook/fail" ? 500 : 200, { "content-type": "application/json" }); res.end("{}");
  }); });
  const app = makeApp({ packsDir: PACKS });
  const admin = await startAdmin(app, "tok");
  try {
    for (const s of okta.secrets ?? []) app.secrets.set(s, `fake-${s.toLowerCase()}-0123456789`);
    const bases = Object.fromEntries(Object.keys(okta.config ?? {}).filter((k) => k.endsWith("_base") || k === "base_url").map((k) => [k, mock.url]));
    assert.deepEqual(app.configurePack("okta", { config: { ...(okta.config ?? {}), ...bases }, egress_hosts: [`127.0.0.1:${mock.port}`] }).errors, []);
    const hook = app.createHook({ name: "h", auth: "none" });
    const http = (id: string, method: string, path: string, more: Record<string, unknown> = {}) => ({ id, type: "http", method, url: `${mock.url}${path}`, ...more });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: [`127.0.0.1:${mock.port}`] }, steps: [
      { id: "ask", type: "approval", message: "go?" },
      { id: "look", type: "action", action: "okta.get_user", input: { login: "a@example.com" } },
      { id: "suspend", type: "action", action: "okta.suspend_user", input: { user_id: "00uAAA" } },
      { id: "signout", type: "foreach", items: "{{ event.body.users }}", do: { id: "one", type: "action", action: "okta.clear_sessions", input: { user_id: "{{ item }}" } } },
      http("read", "GET", "/hook/read"), http("tell", "POST", "/hook/tell"), http("broken", "POST", "/hook/fail", { allow_failure: true }),
    ] }).errors, []);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ users: ["00uAAA", "00uBBB"] })), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
    await app.engine.idle();
    assert.equal((app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status, "succeeded", JSON.stringify(app.db.prepare("SELECT step_id,status,error FROM run_steps").all()));

    const sent = seen.length;
    await app.engine.dryRun(JSON.parse((app.db.prepare("SELECT json FROM workflows WHERE id='w'").get() as { json: string }).json), { id: "evt_x", hook: hook.id, body: { users: ["00uAAA"] }, headers: {}, query: {}, method: "POST", content_type: "application/json", received_at: 0, raw_sha256: "0".repeat(64) });
    assert.equal(seen.length, sent, "a dry run sends nothing");

    const want = [
      { step_id: "signout", action: "okta.clear_sessions", times: 2 },
      { step_id: "tell", action: `http POST 127.0.0.1:${mock.port}`, times: 1 },
    ];
    assert.deepEqual(app.engine.notUndone(run), want);
    const detail = await (await fetch(`${admin.url}/api/runs/${run}`, { headers: { authorization: "Bearer tok" } })).json() as { not_undone: unknown };
    assert.deepEqual(detail.not_undone, want);

    const back = await app.engine.rollbackRun(run, "erin", "false positive");
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.deepEqual(back.results!.map((r) => r.undo), ["okta.unsuspend_user"]);
    assert.deepEqual(back.not_undone, want, "the undo itself is not a new change to list");
    const again = await app.engine.rollbackRun(run, "erin", "again");
    assert.deepEqual([again.error, again.not_undone], ["nothing to roll back", want]);
  } finally { await admin.close(); await mock.close(); }
});
