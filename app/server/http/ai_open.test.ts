// The AI lane's "Open (core)" wiring: AI-8 daily budget, AI-12 timeout, AI-15 per-workflow budget, AI-19 approval rationale,
// AI-16 retro-hunt, AI-18 replay, AI-11 noise and AI-17 case brief routes.
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { makeApp, startAdmin, listen, tmp } from "../../tests/helpers.ts";
import { anthropicRoute } from "../app.ts";
import { RoutedProvider } from "../ai/router.ts";
import { OfflineProvider } from "../ai/provider.ts";
import { AUTO_HUNT } from "../engine/engine.ts";
import { HUNT_MAX_ALERT_BYTES } from "./admin.ts";
import type { AIProvider } from "../ai/provider.ts";

const paid = (): AIProvider & { calls: number } => {
  const p = { name: "paid", calls: 0, async complete() { p.calls++; return { text: '{"verdict":"benign"}', model: "m1", provider: "paid", usage: { input_tokens: 10, output_tokens: 10 } }; } };
  return p;
};
const send = (app: ReturnType<typeof makeApp>, hook: string, body: unknown) =>
  app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" });

test("AI-8/AI-12: the Anthropic route gets 60 s and the env budget; a malformed budget refuses to start", () => {
  const plain = anthropicRoute({ ANTHROPIC_API_KEY: "test-not-a-key" });
  assert.equal(plain.timeout_ms, 60_000);
  assert.equal(plain.daily_budget_usd, undefined);
  assert.equal(anthropicRoute({ ANTHROPIC_API_KEY: "test-not-a-key", SANTO_AI_DAILY_BUDGET_USD: "2.5" }).daily_budget_usd, 2.5);
  assert.equal(anthropicRoute({ ANTHROPIC_API_KEY: "test-not-a-key", SANTO_AI_DAILY_BUDGET_USD: "0" }).daily_budget_usd, 0);
  for (const bad of ["abc", "-1", "$5", "Infinity"]) assert.throws(() => anthropicRoute({ ANTHROPIC_API_KEY: "test-not-a-key", SANTO_AI_DAILY_BUDGET_USD: bad }), /SANTO_AI_DAILY_BUDGET_USD/, bad);
});

test("AI-8: spend already in run_costs today counts after a restart; yesterday's does not", async () => {
  const NOW = 1_800_000_000_000, DAY = 86_400_000;
  for (const [at, calls] of [[NOW, 0], [NOW - DAY, 1]] as const) {
    const model = paid();
    const routed = new RoutedProvider([{ provider: model, daily_budget_usd: 1 }, { provider: new OfflineProvider() }], { now: () => NOW });
    const app = makeApp({ ai: routed, now: () => NOW });
    app.db.prepare("INSERT INTO run_costs(run_id,provider,model,ok,ms,input_tokens,output_tokens,cost_usd,estimated,at) VALUES(NULL,'paid','m1',1,1,1,1,5,0,?)").run(at);
    const r = await routed.complete({ system: "s", prompt: "p" });
    assert.equal(model.calls, calls, `row at ${at === NOW ? "today" : "yesterday"}`);
    assert.equal(r.provider, calls ? "paid" : "offline-heuristic");
  }
});

test("AI-15: budget_usd_per_day sends only the capped workflow to the offline analyst, and the audit says so", async () => {
  const model = paid();
  const app = makeApp({ ai: model });
  const hook = app.createHook({ name: "h", auth: "none" });
  const wf = (id: string, cap: number) => ({ id, name: id, trigger: { hook: hook.id }, steps: [{ id: "t", type: "ai", instruction: "triage", input: "{{ event.body }}", budget_usd_per_day: cap }] });
  assert.equal(app.saveWorkflow(wf("capped", 0)).ok, true);
  assert.equal(app.saveWorkflow(wf("open", 100)).ok, true);
  for (const bad of [-1, "5", null]) assert.match(JSON.stringify(app.saveWorkflow(wf("bad", bad as never))), /budget_usd_per_day must be a number/, String(bad));
  send(app, hook.id, { a: 1 });
  await app.engine.idle();
  const provider = (id: string) => JSON.parse((app.db.prepare("SELECT s.output_json AS o FROM run_steps s JOIN runs r ON r.id=s.run_id WHERE r.workflow_id=?").get(id) as { o: string }).o).provider;
  assert.equal(provider("capped"), "offline-heuristic");
  assert.equal(provider("open"), "paid");
  assert.equal(model.calls, 1);
  const rows = app.db.prepare("SELECT data_json FROM audit WHERE action='ai.workflow_budget_reached'").all() as { data_json: string }[];
  assert.equal(rows.length, 1);
  assert.match(rows[0]!.data_json, /"workflow":"capped"/);
});

const IP = "203.0.113.77";
const PACK = {
  id: "lab", name: "Lab", version: "1.0.0", description: "Mock intel and EDR for agent tests.", egress_hosts: ["lab.example.com"],
  config: { base_url: "https://lab.example.com" },
  config_schema: { type: "object", properties: { base_url: { type: "string", format: "uri" } }, required: ["base_url"] },
  actions: {
    lookup_ip: { title: "IP reputation", input_schema: { type: "object", required: ["ip"], properties: { ip: { type: "string", format: "ipv4" } } }, http: { method: "GET", url: "{{ config.base_url }}/ip/{{ input.ip }}" } },
    isolate_host: { title: "Isolate host", requires_approval: true, input_schema: { type: "object", required: ["ip"], properties: { ip: { type: "string", format: "ipv4" } } }, http: { method: "POST", url: "{{ config.base_url }}/isolate", body: { ip: "{{ input.ip }}" } } },
  },
};
const AGENT = { id: "investigate", type: "agent", goal: "Investigate the alert.", tools: [{ action: "lab.lookup_ip", kind: "read" }, { action: "lab.isolate_host" }], max_steps: 6 };

async function agentRun(isolateIp: string) {
  const target = await listen((req, res) => { req.resume(); req.on("end", () => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ reputation: "malicious" })); }); });
  const packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
  writeFileSync(join(packsDir, "lab.json"), JSON.stringify(PACK));
  const app = makeApp({ packsDir });
  assert.deepEqual(app.configurePack("lab", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] }), { ok: true, errors: [] });
  const hook = app.createHook({ name: "alerts", auth: "none" });
  const earlier = send(app, hook.id, { note: `seen ${IP} yesterday` }).event_id as string;
  const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id, when: "event.body.alert != null" }, steps: [
    AGENT, { id: "ok", type: "approval", message: "Isolate?" }, { id: "isolate", type: "action", action: "lab.isolate_host", input: { ip: isolateIp } }] });
  assert.deepEqual(saved.errors, []);
  const ev = send(app, hook.id, { alert: "ransomware beacon", src_ip: IP });
  await app.engine.idle();
  const run = ev.runs[0]!;
  const preview = JSON.parse((app.db.prepare("SELECT preview_json AS p FROM approvals WHERE run_id=?").get(run) as { p: string }).p) as { rationale?: { step: string; tool: string; as_proposed: boolean; text: string }[] };
  const output = JSON.parse((app.db.prepare("SELECT output_json AS o FROM run_steps WHERE run_id=? AND step_id='investigate'").get(run) as { o: string }).o);
  return { app, target, run, preview, output, event: ev.event_id as string, earlier };
}

test("AI-19: the approval carries why the agent proposed the action, and says it matches only when a previewed request does", async () => {
  const same = await agentRun("{{ steps.investigate.output.proposed_actions[0].args.ip }}");
  const other = await agentRun("198.51.100.9");
  try {
    assert.equal(same.preview.rationale?.length, 1);
    const r = same.preview.rationale![0]!;
    assert.deepEqual([r.step, r.tool, r.as_proposed], ["investigate", "lab.isolate_host", true]);
    assert.match(r.text, /^Approve: lab\.isolate/);
    assert.match(r.text, /the action runs with exactly the arguments shown\.$/);
    const o = other.preview.rationale![0]!;
    assert.equal(o.as_proposed, false);
    assert.doesNotMatch(o.text, /exactly the arguments shown/);
    assert.match(o.text, /No previewed request matches this proposal exactly/);
  } finally { await same.target.close(); await other.target.close(); }
});

test("AI-16 + AI-18: a bad verdict hunts the store; the hunt and replay routes answer; a tampered record diverges", async () => {
  const t = await agentRun("{{ steps.investigate.output.proposed_actions[0].args.ip }}");
  const admin = await startAdmin(t.app, "boot");
  try {
    assert.ok(["malicious", "suspicious"].includes(t.output.final.verdict), t.output.final.verdict);
    assert.equal(t.output.hunt.scope.events, 1);
    const call = async (method: string, path: string) => { const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: "Bearer boot", "content-type": "application/json" }, body: method === "GET" ? undefined : "{}" }); return { status: r.status, body: (await r.json()) as Record<string, any> }; };
    const hunt = await call("GET", `/api/events/${t.event}/hunt`);
    assert.equal(hunt.status, 200);
    assert.deepEqual(hunt.body.hits.find((h: { indicator: string }) => h.indicator === IP).events, [t.earlier]);
    assert.equal((await call("GET", "/api/events/evt_00/hunt")).status, 404);
    t.app.db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES('evt_ff','hk',0,'POST',?,'h')").run(Buffer.from("a.".repeat(HUNT_MAX_ALERT_BYTES)));
    const huge = await call("GET", "/api/events/evt_ff/hunt");
    assert.deepEqual([huge.status, huge.body.error], [422, "alert_too_large_to_sweep"]);

    const ok = await call("POST", `/api/runs/${t.run}/steps/investigate/replay`);
    assert.deepEqual([ok.status, ok.body], [200, { identical: true, diffs: [] }]);
    assert.equal((t.app.db.prepare("SELECT actor FROM audit WHERE action='agent.replayed'").get() as { actor: string }).actor, "user:bootstrap", "the audit says who replayed");
    assert.equal((await call("POST", `/api/runs/${t.run}/steps/nope/replay`)).status, 404);
    assert.equal((await call("POST", `/api/runs/${t.run}/steps/ok/replay`)).status, 422);
    const tampered = structuredClone(t.output);
    tampered.proposed_actions[0].args.ip = "198.51.100.9";
    t.app.db.prepare("UPDATE run_steps SET output_json=? WHERE run_id=? AND step_id='investigate'").run(JSON.stringify(tampered), t.run);
    const bad = await call("POST", `/api/runs/${t.run}/steps/investigate/replay`);
    assert.deepEqual([bad.body.identical, bad.body.diffs], [false, ["proposed actions differ"]]);

    const cid = t.app.cases.create({ title: "Beacon", severity: "high", run_id: t.run });
    const brief = await call("GET", `/api/cases/${cid}/brief`);
    assert.equal(brief.status, 200);
    assert.equal(brief.body.case_id, cid);
    assert.equal(brief.body.ai[0].run_id, t.run);
    assert.equal((await call("GET", "/api/cases/case_00/brief")).status, 404);
    const noise = await call("GET", "/api/ai/noise?days=14");
    assert.deepEqual([noise.status, noise.body], [200, []]);
  } finally { await admin.close(); await t.target.close(); }
});

test("AI-16: the automatic hunt is rate limited and size bounded, and the record says it was skipped", async () => {
  const t = await agentRun("{{ steps.investigate.output.proposed_actions[0].args.ip }}");
  try {
    const hook = (t.app.db.prepare("SELECT hook_id AS h FROM events WHERE id=?").get(t.event) as { h: string }).h;
    const huntOf = async () => {
      const ev = send(t.app, hook, { alert: "ransomware beacon", src_ip: IP });
      await t.app.engine.idle();
      return JSON.parse((t.app.db.prepare("SELECT output_json AS o FROM run_steps WHERE run_id=? AND step_id='investigate'").get(ev.runs[0]!) as { o: string }).o).hunt;
    };
    const second = await huntOf(); // right after the first run's hunt
    assert.deepEqual(second, { skipped: true, summary: "automatic hunt skipped (another ran moments ago): an analyst can run it for this event" });
    let later = Date.now() + AUTO_HUNT.minIntervalMs + 1000;
    t.app.engine.d.now = () => later;
    // An alert this big exhausts the agent's token budget before it concludes, so the size guard is exercised directly.
    t.app.db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES('evt_huge',?,0,'POST',?,'h')").run(hook, Buffer.alloc(AUTO_HUNT.maxAlertBytes + 1, 120));
    const guard = t.app.engine as unknown as { autoHunt: (id: string) => { summary: string } };
    assert.match(guard.autoHunt("evt_huge").summary, /this alert is too large/);
    later += AUTO_HUNT.minIntervalMs + 1000;
    t.app.db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES('evt_big',?,?,'POST',?,'h')").run(hook, later, Buffer.alloc(AUTO_HUNT.maxBytes + 1, 120));
    const partial = await huntOf(); // the next-newest event alone exceeds the byte budget: only the alert itself is read, and it says so
    assert.equal(partial.truncated, true);
    assert.match(String(partial.summary), /Partial search: only the newest 1 of \d+ events/);
  } finally { await t.target.close(); }
});

test("AI-11 + AI-16: a viewer is refused the hunt and the noise suggestions", async () => {
  const app = makeApp();
  const admin = await startAdmin(app, "boot-token-000000000000");
  try {
    const req = async (token: string, method: string, path: string, body?: unknown) => { const r = await fetch(`${admin.url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: (await r.json()) as Record<string, any> }; };
    const pw = "correct horse battery";
    assert.equal((await req("boot-token-000000000000", "POST", "/api/users", { name: "root", role: "admin", password: pw })).status, 201);
    const root = (await req("-", "POST", "/api/login", { name: "root", password: pw })).body.token as string;
    assert.equal((await req(root, "POST", "/api/users", { name: "eyes", role: "viewer", password: pw })).status, 201);
    const eyes = (await req("-", "POST", "/api/login", { name: "eyes", password: pw })).body.token as string;
    for (const path of ["/api/ai/noise", "/api/events/evt_ab/hunt"]) assert.equal((await req(eyes, "GET", path)).status, 403, path);
    assert.equal((await req(root, "GET", "/api/ai/noise")).status, 200);
  } finally { await admin.close(); }
});
