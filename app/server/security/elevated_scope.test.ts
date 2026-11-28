// Review of elevated audit tagging (core 3058e17). The admin handler enters an AsyncLocalStorage scope {elevated: true} for a
// break-glass principal, and Audit.append tags every row written inside it. An async context is inherited by everything started
// from it: the engine's pump() runs in the `finally` of the run that just ended, so a run queued by an ordinary webhook can be
// started INSIDE the elevated context and have its rows tagged elevated too. False positives bury the real elevated actions.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, startAdmin, listen } from "../../tests/helpers.ts";

const SPEC = "core: start each run in a fresh audit scope (auditScope.run({}, ...) in pump/execute), so an elevated request's context never leaks into unrelated runs";
void SPEC; // fixed by core 2026-10-27; kept as the record of what this test demanded

test("elevated tagging: a webhook run queued behind an elevated run is not tagged elevated", async () => {
  const app = makeApp({ maxConcurrent: 1 });
  const admin = await startAdmin(app, "boot");
  const slow = await listen((_req, res) => { setTimeout(() => res.end("{}"), 300); });
  const call = async (method: string, path: string, token: string | null, body?: unknown) => {
    const r = await fetch(`${admin.url}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  try {
    await call("POST", "/api/users", "boot", { name: "root", role: "admin", password: "correct horse battery" });
    const root = (await call("POST", "/api/login", null, { name: "root", password: "correct horse battery" })).json.token;
    await call("POST", "/api/users", root, { name: "pat", role: "approver", password: "correct horse battery" });
    const pat = (await call("POST", "/api/login", null, { name: "pat", password: "correct horse battery" })).json.token;
    const el = (await call("POST", "/api/break-glass", pat, { reason: "INC-4711 ransomware on file servers, admin on call unreachable" })).json.token;
    const manual = app.createHook({ name: "manual", auth: "none" }), alerts = app.createHook({ name: "alerts", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "slowcall", name: "slow", trigger: { hook: manual.id }, steps: [{ id: "x", type: "http", method: "POST", url: `${slow.url}/x` }] }).errors, []);
    assert.deepEqual(app.saveWorkflow({ id: "triage", name: "triage", trigger: { hook: alerts.id }, steps: [{ id: "l", type: "log", message: "ordinary alert" }] }).errors, []);
    assert.equal((await call("POST", `/api/hooks/${manual.id}/test`, el, { body: {} })).status, 202, "the elevated user starts a slow run");
    // An ordinary webhook arrives while it runs; with one worker it waits in the queue.
    app.ingress.ingest(app.ingress.hook(alerts.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
    await app.engine.idle();
    const runOf = (wf: string) => (app.db.prepare("SELECT id FROM runs WHERE workflow_id=?").get(wf) as { id: string }).id;
    const rowsFor = (run: string) => (app.db.prepare("SELECT action, data_json FROM audit").all() as { action: string; data_json: string }[])
      .map((r) => ({ action: r.action, d: JSON.parse(r.data_json) })).filter((r) => r.d && r.d.run === run);
    const elevatedRun = rowsFor(runOf("slowcall")), ordinary = rowsFor(runOf("triage"));
    assert.ok(elevatedRun.length > 0 && ordinary.length > 0, "both runs wrote audit rows");
    assert.ok(elevatedRun.some((r) => r.d.elevated === true), "precondition: the elevated user's own run is tagged");
    assert.deepEqual(ordinary.filter((r) => r.d.elevated).map((r) => r.action), [], "the webhook's run was tagged as an elevated action");
  } finally { await admin.close(); await slow.close(); }
});
