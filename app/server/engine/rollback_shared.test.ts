// A repeat alert makes a second run that contains the same target. Undoing one run's action would release what the other
// still counts on, so a rollback is refused, naming that run, until the person says so.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { makeApp, listen } from "../../tests/helpers.ts";
import type { Pack } from "../packs/packs.ts";

const PACKS = join(import.meta.dirname, "..", "..", "packs");

test("a rollback that would undo another run's containment is refused, naming that run; shared_ok goes ahead and is audited", async () => {
  const okta = JSON.parse(readFileSync(join(PACKS, "okta.json"), "utf8")) as Pack;
  const seen: string[] = [];
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { seen.push(req.url ?? ""); res.setHeader("content-type", "application/json"); res.end("{}"); }); });
  try {
    const app = makeApp({ packsDir: PACKS });
    for (const s of okta.secrets ?? []) app.secrets.set(s, `fake-${s.toLowerCase()}-0123456789`);
    const bases = Object.fromEntries(Object.keys(okta.config ?? {}).filter((k) => k.endsWith("_base") || k === "base_url").map((k) => [k, mock.url]));
    assert.deepEqual(app.configurePack("okta", { config: { ...(okta.config ?? {}), ...bases }, egress_hosts: [`127.0.0.1:${mock.port}`] }).errors, []);
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: "okta.suspend_user", input: { user_id: "{{ event.body.user }}" } },
    ] }).errors, []);
    const contain = async (user: string, n: number) => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ user, n })), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      return run;
    };
    const first = await contain("00uAAA", 1), second = await contain("00uAAA", 2), other = await contain("00uBBB", 3);
    assert.equal(seen.length, 3);

    assert.deepEqual(app.engine.sharedUndos(other), [], "a different target is not shared");
    const refused = await app.engine.rollbackRun(second, "erin", "duplicate");
    assert.equal(refused.ok, false);
    assert.match(refused.error ?? "", new RegExp(`^shared_with_other_run: ${first} `));
    assert.deepEqual(refused.shared!.map((x) => [x.undo, x.run]), [["okta.unsuspend_user", first]]);
    assert.equal(seen.length, 3, "nothing was released");
    assert.deepEqual(app.db.prepare("SELECT status FROM compensations WHERE run_id=?").all(second).map((r) => (r as { status: string }).status), ["pending"]);

    const forced = await app.engine.rollbackRun(second, "erin", "duplicate, checked", true);
    assert.equal(forced.ok, true, JSON.stringify(forced));
    assert.equal(seen.length, 4);
    const started = app.db.prepare("SELECT data_json FROM audit WHERE action='run.rollback_started'").all().map((r) => JSON.parse((r as { data_json: string }).data_json) as { shared_ok?: string[] });
    assert.deepEqual(started.map((s) => s.shared_ok), [[first]]);
    assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='rollback.refused'").get()!.n, 1);

    // Once the second run's hold is undone, the first shares nothing and rolls back without the flag.
    assert.equal((await app.engine.rollbackRun(first, "erin", "false positive")).ok, true);
    assert.equal((await app.engine.rollbackRun(other, "erin", "false positive")).ok, true);
  } finally { await mock.close(); }
});
