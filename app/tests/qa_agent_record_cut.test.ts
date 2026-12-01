// The two stages of fitting an agent's record (cc839f2). Core's agent_record.test.ts never needs the second one, and does
// not look at the lookup answers when the first is enough (its long answer, a run of one letter, is redacted to a short
// token). An answer made of quote marks doubles each time it is encoded,
// so fourteen of them pass the limit by themselves. The setup is the same as core's.
//   node --disable-warning=ExperimentalWarning --test tests/qa_agent_record_cut.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen, tmp } from "./helpers.ts";

const IPS = Array.from({ length: 15 }, (_, i) => `203.0.113.${i + 1}`);
const PACK = {
  id: "lab", name: "Lab", version: "1.0.0", description: "Mock intel and EDR.", egress_hosts: ["lab.example.com"],
  config: { base_url: "https://lab.example.com" },
  config_schema: { type: "object", properties: { base_url: { type: "string", format: "uri" } }, required: ["base_url"] },
  actions: {
    lookup_ip: { title: "IP reputation", input_schema: { type: "object", required: ["ip"], properties: { ip: { type: "string", format: "ipv4" } } }, http: { method: "GET", url: "{{ config.base_url }}/ip/{{ input.ip }}" } },
    isolate_host: { title: "Isolate host", requires_approval: true, input_schema: { type: "object", required: ["ip"], properties: { ip: { type: "string", format: "ipv4" } } }, http: { method: "POST", url: "{{ config.base_url }}/isolate", body: { ip: "{{ input.ip }}" } } },
  },
};

async function investigate(answer: string) {
  const target = await listen((_req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ reputation: "malicious", detail: answer })); });
  const packsDir = join(tmp(), "packs"); mkdirSync(packsDir);
  writeFileSync(join(packsDir, "lab.json"), JSON.stringify(PACK));
  let turn = 0;
  const pad = "x".repeat(15_700);
  const ai = { name: "wordy", async complete() {
    const n = turn++;
    const reply = n < IPS.length - 1 ? { call: { tool: "lab.lookup_ip", args: { ip: IPS[n] } }, thinking: pad }
      : n === IPS.length - 1 ? { call: { tool: "lab.isolate_host", args: { ip: IPS[0] } }, thinking: pad }
      : { final: { verdict: "malicious", severity: "high", confidence: 0.9, summary: "the first address is a known bad one", citations: ["obs-1"] } };
    return { text: JSON.stringify(reply), model: "wordy", provider: "wordy", usage: { input_tokens: 10, output_tokens: 10 } }; // reported, so the token budget does not end it early
  } };
  const app = makeApp({ packsDir, ai });
  assert.deepEqual(app.configurePack("lab", { config: { base_url: target.url }, egress_hosts: [`127.0.0.1:${target.port}`] }), { ok: true, errors: [] });
  const hook = app.createHook({ name: "alerts", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "investigate", type: "agent", goal: "Investigate.", tools: [{ action: "lab.lookup_ip", kind: "read" }, { action: "lab.isolate_host" }], max_steps: 20, max_tokens: 200_000, budget_usd: 5 },
    { id: "ok", type: "approval", message: "Isolate?" },
    { id: "act", type: "action", action: "lab.isolate_host", input: { ip: "{{ steps.investigate.output.proposed_actions[0].args.ip }}" } },
  ] }).errors, []);
  const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ alert: "beacon", addresses: IPS })), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const record = (app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='investigate'").get(run) as { output_json: string }).output_json;
  const preview = (app.db.prepare("SELECT preview_json FROM approvals WHERE run_id=?").get(run) as { preview_json: string }).preview_json;
  return { app, run, target, record, preview: JSON.parse(preview) as { rationale?: { tool: string; text: string }[] } };
}

type Kept = { final?: { summary: string }; observations: { result?: string }[]; transcript: unknown[]; record_cut?: string };

test("when leaving out the replies is enough, every lookup answer is kept whole", async () => {
  const t = await investigate("word ".repeat(1580));
  try {
    const r = JSON.parse(t.record) as Kept;
    assert.deepEqual(r.transcript, []);
    assert.equal(r.observations.length, IPS.length - 1);
    for (const o of r.observations) assert.ok(o.result!.length > 7900 && !o.result!.endsWith("... [cut]"), String(o.result!.length));
    assert.doesNotMatch(r.record_cut ?? "", /lookup answer/);
  } finally { await t.target.close(); }
});

test("when the lookup answers alone are too long, they are cut and the conclusion is still kept", async () => {
  const t = await investigate("\"".repeat(7900));
  try {
    assert.ok(t.record.length <= 200_000, String(t.record.length));
    const r = JSON.parse(t.record) as Kept;
    assert.equal(r.final?.summary, "the first address is a known bad one");
    assert.equal(r.observations?.length, IPS.length - 1);
    for (const o of r.observations) assert.equal(o.result!.length, 1000 + "... [cut]".length);
    assert.match(r.record_cut ?? "", /each lookup answer is cut to 1000 characters/);
    assert.match(t.preview.rationale![0]!.text, /the first address is a known bad one/);
  } finally { await t.target.close(); }
});
