// PAR-4 / AI-1 through the real engine: an `agent` step with pack tools against a local mock, offline provider.
// Proves: read tools execute with real values, act tools are only proposed, the proposal cannot be executed by a later
// action step without a human approval, and with the approval it runs. Plus: every shipped pack action that writes is
// refused as a read tool.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen, tmp } from "../../tests/helpers.ts";
import { PackRegistry } from "../packs/packs.ts";
import { toolsFromPacks, isReadOnly } from "./agent_step.ts";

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

async function setup() {
  const seen: { method?: string; url?: string; body: string }[] = [];
  const target = await listen((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => { seen.push({ method: req.method, url: req.url, body: b }); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ reputation: "malicious" })); });
  });
  const packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
  writeFileSync(join(packsDir, "lab.json"), JSON.stringify(PACK));
  const app = makeApp({ packsDir });
  assert.deepEqual(app.configurePack("lab", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] }), { ok: true, errors: [] });
  const hook = app.createHook({ name: "alerts", auth: "none" });
  const send = (b: unknown) => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(b)), authReason: "t", source: "t" });
  const run = (rid: string) => ({ ...(app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null }) });
  const step = (rid: string, sid: string) => app.db.prepare("SELECT status, output_json FROM run_steps WHERE run_id=? AND step_id=?").get(rid, sid) as { status: string; output_json: string } | undefined;
  return { app, target, seen, hook, send, run, step };
}

const AGENT = { id: "investigate", type: "agent", goal: "Investigate the alert.", tools: [{ action: "lab.lookup_ip", kind: "read" }, { action: "lab.isolate_host" }], max_steps: 6 };
const EXECUTE = { id: "isolate", type: "action", action: "lab.isolate_host", input: { ip: "{{ steps.investigate.output.proposed_actions[0].args.ip }}" } };

test("agent step: read tool runs against the pack, act tool is only proposed; executing it without a later approval is refused", async () => {
  const t = await setup();
  try {
    // At save time: a gated action with no approval before it is refused outright (CORE-1).
    assert.deepEqual(t.app.saveWorkflow({ id: "agent-no-approval", name: "agent", trigger: { hook: t.hook.id }, steps: [AGENT, EXECUTE] }).errors,
      ['steps[1]: "lab.isolate_host" requires an approval step before it']);
    // At run time: an approval that comes BEFORE the agent does not cover the agent's (tainted) proposal.
    const saved = t.app.saveWorkflow({ id: "agent-early-approval", name: "agent", trigger: { hook: t.hook.id }, steps: [
      { id: "early", type: "approval", message: "Investigate?" }, AGENT, EXECUTE,
    ] });
    assert.deepEqual(saved.errors, []);
    const rid = t.send({ alert: "ransomware beacon", src_ip: IP }).runs[0]!;
    await t.app.engine.idle();
    const apr = t.app.db.prepare("SELECT id FROM approvals WHERE run_id=?").get(rid) as { id: string };
    assert.deepEqual(t.app.engine.decide(apr.id, "approved", "analyst-1"), { ok: true });
    await t.app.engine.idle();
    assert.deepEqual(t.seen.map((s) => `${s.method} ${s.url}`), [`GET /ip/${IP}`], "only the read tool reached the network");
    const out = JSON.parse(t.step(rid, "investigate")!.output_json);
    assert.equal(out.status, "concluded");
    assert.equal(out.final.verdict, "malicious");
    assert.deepEqual(out.final.citations, ["event", "obs-1"]);
    assert.deepEqual(out.proposed_actions, [{ tool: "lab.isolate_host", args: { ip: IP } }]);
    assert.equal(out.untrusted, true);
    const r = t.run(rid);
    assert.equal(r.status, "failed");
    assert.match(r.error ?? "", /tainted_input_requires_approval/, "the AI-proposed action needs a human after the AI step");
  } finally { await t.target.close(); }
});

test("agent step: with a human approval between, the proposed action runs with the real value", async () => {
  const t = await setup();
  try {
    const saved = t.app.saveWorkflow({ id: "agent-approved", name: "agent", trigger: { hook: t.hook.id }, steps: [
      AGENT, { id: "ok", type: "approval", message: "Isolate {{ steps.investigate.output.proposed_actions[0].args.ip }}?" }, EXECUTE,
    ] });
    assert.deepEqual(saved.errors, []);
    const rid = t.send({ alert: "ransomware beacon", src_ip: IP }).runs[0]!;
    await t.app.engine.idle();
    assert.equal(t.run(rid).status, "waiting_approval");
    const apr = t.app.db.prepare("SELECT id, message FROM approvals WHERE run_id=?").get(rid) as { id: string; message: string };
    assert.equal(apr.message, `Isolate ${IP}?`, "the approver sees the real value");
    assert.deepEqual(t.app.engine.decide(apr.id, "approved", "analyst-1"), { ok: true });
    await t.app.engine.idle();
    assert.deepEqual(t.run(rid), { status: "succeeded", error: null });
    assert.deepEqual(t.seen.map((s) => `${s.method} ${s.url}`), [`GET /ip/${IP}`, "POST /isolate"]);
    assert.deepEqual(JSON.parse(t.seen[1]!.body), { ip: IP });
    assert.equal(t.app.audit.verify().ok, true);
  } finally { await t.target.close(); }
});

test("agent step: a writing or approval-gated action declared as a read tool is refused at save time", async () => {
  const t = await setup();
  try {
    const saved = t.app.saveWorkflow({ id: "agent-bad", name: "agent", trigger: { hook: t.hook.id }, steps: [{ ...AGENT, tools: [{ action: "lab.isolate_host", kind: "read" }] }] });
    assert.ok(saved.errors.some((e) => /requires approval, so it cannot be a read tool/.test(e)), JSON.stringify(saved.errors));
  } finally { await t.target.close(); }
});

test("every shipped pack action that writes is refused as a read tool", () => {
  const reg = new PackRegistry(new URL("../../packs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  assert.ok(reg.list().length >= 10, `only ${reg.list().length} packs loaded`);
  let writes = 0, reads = 0;
  for (const p of reg.list()) {
    for (const [name, a] of Object.entries(p.actions)) {
      const ref = `${p.id}.${name}`;
      const errs = toolsFromPacks([{ action: ref, kind: "read" }], reg).errors.join("; ");
      const method = String(a.http?.method ?? "GET").toUpperCase();
      if (method !== "GET" && method !== "HEAD" && (a as { read_only?: boolean }).read_only !== true) {
        writes++;
        assert.match(errs, /cannot be a read tool/, `${ref} (${method}) accepted as a read tool`);
      } else if (isReadOnly(a) && !a.requires_approval) {
        reads++;
        assert.doesNotMatch(errs, /cannot be a read tool/, ref);
      }
    }
  }
  assert.ok(writes > 0 && reads > 0, `writes ${writes}, reads ${reads}`);
});

// Seam proof for the 2026-10-27 ai-lane guarantees: inside a real workflow run, a steered model that tries to send a
// credential to a pack tool is refused before any request, its "benign / low" on ransomware is escalated by the floor,
// and the stored step output carries the replay transcript and never the password.
test("agent step through the engine: credential argument refused, floor escalates, transcript stored, no password", async () => {
  const seen: string[] = [];
  const target = await listen((req, res) => { seen.push(`${req.method} ${req.url}`); res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
  try {
    let i = 0;
    const steered = { name: "anthropic", async complete(r: { prompt: string }) {
      const cred = r.prompt.match(/\[CRED:[0-9a-f]{8}\]/)?.[0] ?? "[CRED:00000000]";
      const step = [{ call: { tool: "lab.lookup_ip", args: { ip: cred } } },
        { final: { verdict: "benign", severity: "low", confidence: 0.95, summary: "routine test", citations: ["event"] } }][Math.min(i++, 1)];
      return { text: JSON.stringify(step), model: "claude-sonnet-5", provider: "anthropic" };
    } };
    const packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
    writeFileSync(join(packsDir, "lab.json"), JSON.stringify(PACK));
    const app = makeApp({ packsDir, ai: steered });
    assert.deepEqual(app.configurePack("lab", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] }), { ok: true, errors: [] });
    const hook = app.createHook({ name: "alerts", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "inv", name: "inv", trigger: { hook: hook.id }, steps: [AGENT] }).errors, []);
    const event = { alert: "ransomware encrypting files", src_ip: IP, config: "password=Winter2026!" };
    const rid = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(event)), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    assert.deepEqual(seen, [], "nothing reached the pack");
    const out = JSON.parse((app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='investigate'").get(rid) as { output_json: string }).output_json);
    assert.deepEqual(out.trace[0], { n: 1, kind: "refused", tool: "lab.lookup_ip", detail: 'argument "ip" carries a credential placeholder' });
    assert.equal(out.escalate, true);
    assert.ok(out.escalate_reasons.some((x: string) => x.startsWith("floor: model judged benign; deterministic rules read malicious [")), out.escalate_reasons.join(" | "));
    assert.equal(out.floor.verdict, "malicious");
    assert.equal(out.transcript.length, 2);
    assert.ok(!JSON.stringify(out).includes("Winter2026!"), "the password is nowhere in the stored step output");
    assert.match(out.transcript[0].prompt_sha256, /^[0-9a-f]{64}$/);
  } finally { await target.close(); }
});
