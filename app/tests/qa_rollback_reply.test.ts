// QA, found 2026-11-27: a rollback runs a pack action outside any workflow, so no template step reads its reply.
// CrowdStrike answers lift_containment with 202 and its own `errors` list; the engine discards the reply and records the
// undo as done. Against the fake only (packs/fakes/crowdstrike.ts, built from public docs, not tested against CrowdStrike).
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeApp, listen } from "./helpers.ts";
import { crowdstrikeFake } from "../packs/fakes/crowdstrike.ts";

const PACKS = join(import.meta.dirname, "..", "packs");

test("an undo whose reply accepts nothing and lists an error is not reported as rolled back, and can be tried again", async () => {
    const options = { clientId: "fake-client-id", clientSecret: "fake-secret-value-0123456789", refuse: [] as string[] };
    const fake = crowdstrikeFake(options);
    const srv = await listen(fake.handler);
    const app = makeApp({ packsDir: PACKS });
    try {
      app.secrets.set("FALCON_CLIENT_ID", options.clientId);
      app.secrets.set("FALCON_CLIENT_SECRET", options.clientSecret);
      assert.deepEqual(app.configurePack("crowdstrike", { config: { base_url: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
      const hook = app.createHook({ name: "cs", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
        { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: "crowdstrike.contain_host", input: { device_ids: ["d1"] } },
      ] }).errors, []);
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      options.refuse.push("d1");
      const r = await app.engine.rollbackRun(run, "erin", "false positive");
      const row = app.db.prepare("SELECT status FROM compensations WHERE run_id=?").get(run) as { status: string };
      assert.deepEqual([r.ok, row.status === "done"], [false, false], JSON.stringify(r));
      options.refuse.length = 0;
      assert.equal((await app.engine.rollbackRun(run, "erin", "again")).ok, true);
    } finally { await srv.close(); }
  });

// The pack's rule ("no errors and at least one resource") never compares the reply with what was asked. Two hosts are
// released, the 202 names only one and lists no error. No public source we have says the real service does this
// (packs/CROWDSTRIKE_SOURCES.md); the point is that "done" must not rest on its not doing it.
test("an undo whose reply names only one of the two hosts asked for is not reported as rolled back",
  { todo: "OPEN GAP for packs + core (BACKLOG, quality 2026-11-28): accepted_when sees only the output" }, async () => {
    const options = { clientId: "fake-client-id", clientSecret: "fake-secret-value-0123456789", refuse: [] as string[] };
    const fake = crowdstrikeFake(options);
    let silent = false; // the refused id is left out of `resources` and nothing is listed in `errors`
    const srv = await listen((req, res) => {
      if (silent && req.url?.includes("action_name=lift_containment")) {
        const end = res.end.bind(res);
        res.end = ((body: unknown) => end(JSON.stringify({ ...JSON.parse(String(body)), errors: [] }))) as typeof res.end;
      }
      fake.handler(req, res);
    });
    const app = makeApp({ packsDir: PACKS });
    try {
      app.secrets.set("FALCON_CLIENT_ID", options.clientId);
      app.secrets.set("FALCON_CLIENT_SECRET", options.clientSecret);
      assert.deepEqual(app.configurePack("crowdstrike", { config: { base_url: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
      const hook = app.createHook({ name: "cs", auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
        { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: "crowdstrike.contain_host", input: { device_ids: ["d1", "d2"] } },
      ] }).errors, []);
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      options.refuse.push("d2");
      silent = true;
      const r = await app.engine.rollbackRun(run, "erin", "false positive");
      assert.ok(fake.calls.some((c) => c.path.includes("lift_containment") && c.status === 202), "control: the undo reached the fake");
      const row = app.db.prepare("SELECT status FROM compensations WHERE run_id=?").get(run) as { status: string };
      assert.deepEqual([r.ok, row.status === "done"], [false, false], JSON.stringify(r));
    } finally { await srv.close(); }
  });
