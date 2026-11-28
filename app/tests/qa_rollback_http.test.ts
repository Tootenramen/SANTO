// QA: the shared-rollback rule over the admin API, which is where a person meets it. The engine's own test calls the
// engine directly, so nothing there pins what the route accepts as a yes. Only the JSON boolean true is one.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { makeApp, listen, startAdmin } from "./helpers.ts";
import type { Pack } from "../server/packs/packs.ts";

const PACKS = join(import.meta.dirname, "..", "packs");
const BOOT = "bootstrap-token-for-this-test";

test("POST rollback: a shared undo is refused unless shared_ok is exactly true; the list names the other run", async () => {
  const okta = JSON.parse(readFileSync(join(PACKS, "okta.json"), "utf8")) as Pack;
  const seen: string[] = [];
  const mock = await listen((req, res) => { req.resume(); req.on("end", () => { seen.push(req.url ?? ""); res.setHeader("content-type", "application/json"); res.end("{}"); }); });
  const app = makeApp({ packsDir: PACKS });
  const admin = await startAdmin(app, BOOT);
  try {
    for (const s of okta.secrets ?? []) app.secrets.set(s, `fake-${s.toLowerCase()}-0123456789`);
    const bases = Object.fromEntries(Object.keys(okta.config ?? {}).filter((k) => k.endsWith("_base") || k === "base_url").map((k) => [k, mock.url]));
    assert.deepEqual(app.configurePack("okta", { config: { ...(okta.config ?? {}), ...bases }, egress_hosts: [`127.0.0.1:${mock.port}`] }).errors, []);
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: "okta.suspend_user", input: { user_id: "{{ event.body.user }}" } },
    ] }).errors, []);
    const contain = async (n: number) => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ user: "00uAAA", n })), authReason: "t", source: "t" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      return run;
    };
    const first = await contain(1), second = await contain(2);
    assert.equal(seen.length, 2);
    const api = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(admin.url + path, { method, headers: { authorization: `Bearer ${BOOT}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: await r.json() as any };
    };

    const listed = await api("GET", `/api/runs/${second}/compensations`);
    assert.deepEqual([listed.status, listed.json.map((c: { shared_with: string[] }) => c.shared_with)], [200, [[first]]]);

    for (const shared_ok of [undefined, false, "true", "false", 1, {}, []]) {
      const r = await api("POST", `/api/runs/${second}/rollback`, shared_ok === undefined ? { note: "n" } : { note: "n", shared_ok });
      assert.deepEqual([r.status, String(r.json.error).startsWith(`shared_with_other_run: ${first} `)], [409, true], `shared_ok ${JSON.stringify(shared_ok)}: ${JSON.stringify(r.json)}`);
    }
    assert.equal(seen.length, 2, "nothing was released by any of those");

    const yes = await api("POST", `/api/runs/${second}/rollback`, { note: "checked", shared_ok: true });
    assert.deepEqual([yes.status, yes.json.ok, seen.length], [200, true, 3]);
    assert.equal(app.audit.verify().ok, true);
  } finally { await admin.close(); await mock.close(); }
});
