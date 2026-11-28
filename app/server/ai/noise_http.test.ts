// AI-11 over HTTP, end to end: real events, the real engine and the offline analyst (the default with no model key),
// then GET /api/ai/noise. noise.test.ts uses hand-inserted rows at confidence 0.9; this proves what real runs produce.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { makeApp, startAdmin, listen, tmp } from "../../tests/helpers.ts";

const PACK = {
  id: "lab", name: "Lab", version: "1.0.0", description: "Mock intel for the noise route test.", egress_hosts: ["lab.example.com"],
  config: { base_url: "https://lab.example.com" },
  config_schema: { type: "object", properties: { base_url: { type: "string", format: "uri" } }, required: ["base_url"] },
  actions: { lookup_ip: { title: "IP reputation", input_schema: { type: "object", required: ["ip"], properties: { ip: { type: "string", format: "ipv4" } } }, http: { method: "GET", url: "{{ config.base_url }}/ip/{{ input.ip }}" } } },
};

async function runs(count: number, tools: unknown[], packs: boolean) {
  const target = await listen((req, res) => { req.resume(); req.on("end", () => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ reputation: "benign" })); }); });
  const packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
  writeFileSync(join(packsDir, "lab.json"), JSON.stringify(PACK));
  const app = makeApp(packs ? { packsDir } : {});
  if (packs) assert.deepEqual(app.configurePack("lab", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] }), { ok: true, errors: [] });
  const hook = app.createHook({ name: "backups", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "triage", name: "triage", trigger: { hook: hook.id }, steps: [{ id: "inv", type: "agent", goal: "Investigate the alert.", tools }] }).errors, []);
  for (let i = 0; i < count; i++) {
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ title: "Nightly backup completed successfully", source_ip: "203.0.113.20", n: i })), authReason: "t", source: "t" });
    await app.engine.idle();
  }
  const admin = await startAdmin(app, "boot");
  const get = async (path: string) => { const r = await fetch(`${admin.url}${path}`, { headers: { authorization: "Bearer boot" } }); return { status: r.status, body: (await r.json()) as Record<string, unknown>[] }; };
  return { app, hook: hook.id, get, close: async () => { await admin.close(); await target.close(); } };
}

test("ten enriched benign runs become exactly one suggestion; nine do not", async () => {
  for (const [count, expected] of [[9, 0], [10, 1]] as const) {
    const t = await runs(count, [{ action: "lab.lookup_ip", kind: "read" }], true);
    try {
      const r = await t.get("/api/ai/noise");
      assert.equal(r.status, 200);
      assert.equal(r.body.length, expected, `${count} runs`);
      if (!expected) continue;
      const rows = t.app.db.prepare("SELECT id, created_at FROM runs ORDER BY created_at DESC, rowid DESC").all() as { id: string; created_at: number }[];
      const s = r.body[0]!;
      assert.deepEqual(Object.keys(s).sort(), ["first_at", "hook_id", "last_at", "mean_confidence", "proposal", "rules", "runs", "sample_runs", "workflow_id"]);
      assert.deepEqual([s.workflow_id, s.hook_id, s.rules, s.runs, s.mean_confidence, s.first_at, s.last_at], ["triage", t.hook, ["completed-ok"], 10, 0.85, rows.at(-1)!.created_at, rows[0]!.created_at]);
      assert.equal((s.sample_runs as string[]).length, 5);
      assert.ok((s.sample_runs as string[]).every((id) => rows.some((x) => x.id === id)));
      assert.equal(s.proposal, `10 runs of triage on ${t.hook} (rules completed-ok) were all judged benign at confidence >= 0.8 with no escalation or rejection. Consider a trigger condition or a dedup window for this pattern; review the sample runs first.`);
      for (const days of ["abc", "-5", "100000"]) assert.equal((await t.get(`/api/ai/noise?days=${days}`)).status, 200, days);
    } finally { await t.close(); }
  }
});

// Pins today's behaviour so that changing it is deliberate: without enrichment the offline analyst says benign at 0.7,
// under the 0.8 bar, so on a fresh install with no lookup tool no suggestion ever appears (BACKLOG, FOR THE DIRECTOR).
test("without enrichment the offline analyst is never sure enough to suggest tuning", async () => {
  const t = await runs(12, [{ builtin: "santo.related_events" }], false);
  try {
    const out = JSON.parse((t.app.db.prepare("SELECT output_json AS o FROM run_steps LIMIT 1").get() as { o: string }).o);
    assert.deepEqual([out.final.verdict, out.final.confidence], ["benign", 0.7]);
    assert.deepEqual((await t.get("/api/ai/noise")).body, []);
  } finally { await t.close(); }
});
