// Reversible actions: a pack action may declare `undo` (another action of the same pack, input templated from the original
// call's input and reply). Every real call records a compensation; POST /api/runs/:id/rollback replays them newest-first
// through the normal pack path (schema, secrets, egress, masking), stops at the first failure and resumes from it on retry.
import "../../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen, tmp, startAdmin } from "../../tests/helpers.ts";
import { validatePack } from "./packs.ts";

const pack = {
  id: "edr", name: "EDR", version: "1", egress_hosts: ["edr.example.com"], config: { base: "https://edr.example.com" },
  actions: {
    isolate: { input_schema: { type: "object", required: ["host"], properties: { host: { type: "string" } } }, http: { method: "POST", url: "{{ config.base }}/isolate/{{ input.host }}" },
      undo: { action: "release", input: { host: "{{ input.host }}", ticket: "{{ response.body.containment_id }}" } } },
    release: { input_schema: { type: "object", required: ["host", "ticket"], properties: { host: { type: "string" }, ticket: { type: "string" } } }, http: { method: "POST", url: "{{ config.base }}/release/{{ input.host }}", body: { ticket: "{{ input.ticket }}" } } },
  },
};

test("undo: validated in the pack (same pack, no chains, no secrets)", () => {
  const p = structuredClone(pack) as any;
  assert.deepEqual(validatePack(p), []);
  p.actions.isolate.undo.action = "nope";
  assert.match(validatePack(p).join(), /undo.action must name another action/);
  p.actions.isolate.undo.action = "release"; p.actions.release.undo = { action: "isolate" };
  assert.match(validatePack(p).join(), /must not itself have an undo/);
  delete p.actions.release.undo; p.actions.isolate.undo.input = { k: "{{ secrets.X }}" };
  assert.match(validatePack(p).join(), /undo.input: secrets are only available in http/);
});

test("rollback: undos newest-first with the original reply's ids, once; failures stop and resume; dry runs record nothing", async () => {
  const seen: string[] = [];
  let failRelease = "";
  const srv = await listen(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    seen.push(`${req.url} ${body}`);
    if (req.url!.startsWith("/release/") && req.url!.endsWith(failRelease) && failRelease) { res.statusCode = 503; res.end("{}"); return; }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ containment_id: `c-${req.url!.split("/").pop()}` }));
  });
  const dir = join(tmp(), "packs"); mkdirSync(dir);
  writeFileSync(join(dir, "edr.json"), JSON.stringify(pack));
  const app = makeApp({ packsDir: dir });
  assert.deepEqual(app.packs.errors, []);
  app.configurePack("edr", { config: { base: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] });
  const admin = await startAdmin(app, "boot");
  const call = async (method: string, path: string, body: unknown = { note: "false positive: VPN egress" }) => { const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body) : undefined }); return { status: r.status, body: (await r.json()) as any }; };
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "contain", name: "contain", trigger: { hook: hook.id }, steps: [
      { id: "a", type: "action", action: "edr.isolate", input: { host: "{{ event.body.hosts[0] }}" } },
      { id: "b", type: "action", action: "edr.isolate", input: { host: "{{ event.body.hosts[1] }}" } },
    ] }).ok, true);
    const ev = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"hosts":["h1","h2"]}'), authReason: "t", source: "t" });
    await app.engine.idle();
    const run = ev.runs[0]!;
    const comps = (await call("GET", `/api/runs/${run}/compensations`)).body as { undo_action: string; input_json: string; status: string }[];
    assert.deepEqual(comps.map((c) => [c.undo_action, JSON.parse(c.input_json), c.status]), [["edr.release", { host: "h1", ticket: "c-h1" }, "pending"], ["edr.release", { host: "h2", ticket: "c-h2" }, "pending"]]);
    // A dry run (simulation) records nothing to undo.
    await app.dryRun("contain", ev.event_id);
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM compensations").get() as { n: number }).n, 2);
    // First rollback: h2 is released first (newest first), h1's release fails -> stops, reported, resumable.
    const noNote = await call("POST", `/api/runs/${run}/rollback`, {});
    assert.equal(noNote.status, 409);
    assert.match(noNote.body.error, /note_required/);
    failRelease = "h1";
    const r1 = await call("POST", `/api/runs/${run}/rollback`);
    assert.equal(r1.status, 409);
    assert.deepEqual(r1.body.results.map((x: { undo: string; status: string }) => x.status), ["done", "failed"]);
    assert.deepEqual(seen.filter((s) => s.startsWith("/release/")).map((s) => s.split(" ")[0]), ["/release/h2", "/release/h1"]);
    assert.match(seen.find((s) => s.startsWith("/release/h2"))!, /"ticket":"c-h2"/);
    failRelease = "";
    const r2 = await call("POST", `/api/runs/${run}/rollback`);
    assert.equal(r2.status, 200);
    assert.deepEqual(r2.body.results.map((x: { status: string }) => x.status), ["done"], "only what was left");
    assert.equal((await call("POST", `/api/runs/${run}/rollback`)).status, 409, "nothing left to undo");
    assert.equal(seen.filter((s) => s.startsWith("/release/h2")).length, 1, "each undo executes once");
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM compensations").get() as { n: number }).n, 2, "undos record no undos");
    for (const a of ["run.rollback_started", "compensation.done", "compensation.failed", "compensation.recorded"]) assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action=?").get(a), a);
    assert.equal(app.audit.verify().ok, true);
  } finally { await admin.close(); await srv.close(); }
});

test("rollback: separation of duties applies when the workflow sets it (the run's trigger cannot roll it back alone)", async () => {
  const srv = await listen(async (req, res) => { for await (const _ of req) { /* drain */ } res.setHeader("content-type", "application/json"); res.end('{"containment_id":"c1"}'); });
  const dir = join(tmp(), "packs"); mkdirSync(dir);
  writeFileSync(join(dir, "edr.json"), JSON.stringify(pack));
  const app = makeApp({ packsDir: dir });
  app.configurePack("edr", { config: { base: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] });
  try {
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.equal(app.saveWorkflow({ id: "w", name: "w", separation_of_duties: true, trigger: { hook: hook.id }, steps: [{ id: "a", type: "action", action: "edr.isolate", input: { host: "h1" } }] }, "dana").ok, true);
    const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const r = await app.engine.rollbackRun(run, "dana", "mistake");
    assert.equal(r.ok, false);
    assert.match(String(r.error), /separation|author|duties/i);
    assert.ok(app.db.prepare("SELECT 1 FROM audit WHERE action='rollback.refused'").get());
    assert.equal((await app.engine.rollbackRun(run, "erin", "confirmed benign")).ok, true);
  } finally { await srv.close(); }
});
