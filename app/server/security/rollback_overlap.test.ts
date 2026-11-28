// The shared-undo guard from the other side: two runs that hold the same host must not release it for each other without
// a person saying so, however the two requests were written. The identical-request case is the control.
// A test marked `todo` is an OPEN GAP: it runs, it fails, and it does not turn the suite red. Whoever closes the gap removes
// the mark. Never remove a row to get green.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../../tests/helpers.ts";
import type { Pack } from "../packs/packs.ts";

const PACKS = join(import.meta.dirname, "..", "..", "packs");
const PACK = JSON.parse(readFileSync(join(PACKS, "sentinelone.json"), "utf8")) as Pack;

/** Run A disconnects `a`, run B disconnects `b`, then A is rolled back without shared_ok. Returns the result and every
 *  reconnect request that left. */
async function rollbackFirst(a: string[], b: string[]): Promise<{ ok: boolean; error: string; reconnects: string[] }> {
  const reconnects: string[] = [];
  const mock = await listen((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url?.endsWith("/actions/connect")) reconnects.push(body);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: { affected: 1 } }));
    });
  });
  const app = makeApp({ packsDir: PACKS });
  try {
    for (const s of PACK.secrets ?? []) app.secrets.set(s, `fake-${s.toLowerCase()}-0123456789`);
    const bases = Object.fromEntries(Object.keys(PACK.config ?? {}).filter((k) => k.endsWith("_base") || k === "base_url").map((k) => [k, mock.url]));
    assert.deepEqual(app.configurePack("sentinelone", { config: { ...(PACK.config ?? {}), ...bases }, egress_hosts: [`127.0.0.1:${mock.port}`] }).errors, []);
    const hook = app.createHook({ name: "h", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: "sentinelone.disconnect_agent", input: { agent_ids: "{{ event.body.ids }}" } },
    ] }).errors, []);
    const contain = async (ids: string[], n: number) => {
      const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ ids, n })), authReason: "test", source: "test" }).runs[0]!;
      await app.engine.idle();
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      return run;
    };
    const first = await contain(a, 1);
    await contain(b, 2);
    assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM compensations WHERE status='pending'").get() as { n: number }).n, 2, "both runs hold an open undo, or nothing was tested");
    const r = await app.engine.rollbackRun(first, "erin", "test");
    return { ok: r.ok, error: String(r.error ?? ""), reconnects };
  } finally { app.db.close(); await mock.close(); }
}

async function refused(a: string[], b: string[]) {
  const r = await rollbackFirst(a, b);
  assert.deepEqual(r.reconnects, [], "no host another run holds is released without shared_ok");
  assert.match(r.error, /^shared_with_other_run/);
}

test("shared undo: control, the same request in two runs is refused and nothing is sent", async () => {
  await refused(["a1"], ["a1"]);
});

test("shared undo: control, two runs on different hosts do not block each other", async () => {
  const r = await rollbackFirst(["a1"], ["a2"]);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.reconnects.length, 1);
});

const GAP = { todo: "OPEN GAP for core (security, 2026-11-28): sharedUndos compares input_json as one string" };

test("shared undo: the same two hosts listed in another order are still shared", GAP, async () => {
  await refused(["a1", "a2"], ["a2", "a1"]);
});

test("shared undo: a host inside a longer list is still shared", GAP, async () => {
  await refused(["a1", "a2"], ["a1"]);
});
