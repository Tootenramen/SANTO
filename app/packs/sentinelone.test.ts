// SentinelOne pack against the fake in fakes/sentinelone.ts. Built from public docs. Not tested against SentinelOne.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import { sentineloneFake } from "./fakes/sentinelone.ts";
import type { FakeOptions } from "./fakes/sentinelone.ts";
import type { Pack } from "../server/packs/packs.ts";

const LABEL = "Built from public docs. Not tested against SentinelOne.";
const DIR = import.meta.dirname;
const pack = JSON.parse(readFileSync(join(DIR, "sentinelone.json"), "utf8")) as Pack & { description: string; verified: boolean };
const TOKEN = "fake-s1-token-value-0123456789";
const READS = ["get_agent", "get_threat"];

test("the pack carries the label, stays unverified, never calls itself supported, and every change waits for approval", () => {
  assert.ok(pack.description.startsWith(LABEL));
  assert.equal(pack.verified, false);
  assert.doesNotMatch(JSON.stringify(pack), /\bsupported\b/i);
  for (const [name, a] of Object.entries(pack.actions)) {
    assert.ok(a.description?.includes(LABEL), `${name}: label`);
    if (READS.includes(name)) assert.equal(a.http.method, "GET", `${name} only reads`);
    else assert.equal(a.requires_approval, true, `${name} changes something`);
  }
  assert.ok(readFileSync(join(DIR, "README.md"), "utf8").split("\n").some((l) => l.includes("(sentinelone.json)") && l.includes(LABEL)), "the index row");
});

test("every operation the pack performs has a row with a public source URL", () => {
  const doc = readFileSync(join(DIR, "SENTINELONE_SOURCES.md"), "utf8");
  assert.ok(doc.includes(LABEL));
  for (const op of Object.keys(pack.actions)) {
    const row = doc.split("\n").find((l) => l.startsWith(`| \`${op}\``));
    assert.ok(row, `${op}: a row`);
    assert.match(row!, /https:\/\//, `${op}: a source URL`);
  }
});

async function run(action: string, input: Record<string, unknown>, options: Partial<FakeOptions> = {}, token = TOKEN) {
  const fake = sentineloneFake({ token: TOKEN, agents: ["a1", "a2"], threats: ["t1", "t2"], ...options });
  const srv = await listen(fake.handler);
  const app = makeApp({ packsDir: DIR });
  app.secrets.set("S1_API_TOKEN", token);
  assert.deepEqual(app.configurePack("sentinelone", { config: { base_url: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] }).errors, []);
  const hook = app.createHook({ name: "s1", auth: "none" });
  const gated = pack.actions[action]!.requires_approval === true;
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    ...(gated ? [{ id: "ask", type: "approval", message: "go?" }] : []), { id: "act", type: "action", action: `sentinelone.${action}`, input },
  ] }).errors, []);
  const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  if (gated) {
    assert.equal(fake.calls.length, 0, "nothing is sent before the approval");
    const approval = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(id) as { id: string };
    app.engine.decide(approval.id, "approved", "dana");
    await app.engine.idle();
  }
  const state = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(id) as { status: string; error: string | null };
  const step = app.db.prepare("SELECT output_json FROM run_steps WHERE run_id=? AND step_id='act'").get(id) as { output_json: string | null } | undefined;
  const recorded = JSON.stringify(app.db.prepare("SELECT * FROM run_steps").all()) + JSON.stringify(app.db.prepare("SELECT data_json FROM audit").all()) + String(state.error);
  assert.ok(!recorded.includes(token), "the token is not recorded");
  const unconfirmed = (app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='action.unconfirmed'").get() as { n: number }).n > 0;
  await srv.close();
  return { state, output: step?.output_json ? JSON.parse(step.output_json) : null, calls: fake.calls, unconfirmed };
}

const threats = { threat_ids: ["t1", "t2"] }, agents = { agent_ids: ["a1", "a2"] };
const WRITES: [string, Record<string, unknown>, string, Record<string, unknown>?][] = [
  ["disconnect_agent", agents, "agents/actions/disconnect"],
  ["connect_agent", agents, "agents/actions/connect"],
  ["quarantine_threat", threats, "threats/mitigate/quarantine"],
  ["unquarantine_threat", threats, "threats/mitigate/un-quarantine"],
  ["kill_threat", threats, "threats/mitigate/kill"],
  ["set_analyst_verdict", { ...threats, verdict: "false_positive" }, "threats/analyst-verdict", { analystVerdict: "false_positive" }],
  ["set_incident_status", { ...threats, status: "in_progress" }, "threats/incident", { incidentStatus: "in_progress" }],
  ["add_threat_note", { ...threats, text: "seen" }, "threats/notes", { text: "seen" }],
];

test("every changing action is covered here", () => {
  assert.deepEqual(WRITES.map((w) => w[0]).sort(), Object.keys(pack.actions).filter((n) => !READS.includes(n)).sort());
});

for (const [action, input, route, data] of WRITES) {
  test(`${action}: after approval, one call with only the asked ids; the count is confirmed`, async () => {
    const r = await run(action, input);
    assert.equal(r.state.status, "succeeded", String(r.state.error));
    assert.deepEqual(r.calls.map((c) => [c.method, c.path, c.status]), [["POST", `/web/api/v2.1/${route}`, 200]]);
    const ids = (input.agent_ids ?? input.threat_ids) as string[];
    assert.deepEqual(r.calls[0]!.body, { filter: { ids }, ...(data ? { data } : {}) });
    assert.equal(r.output.affected, 2);
    assert.equal(r.unconfirmed, false);
  });

  test(`${action}: a reply that counts fewer than asked is recorded as not confirmed`, async () => {
    const r = await run(action, input, { agents: ["a1"], threats: ["t1"] });
    assert.equal(r.state.status, "succeeded");
    assert.equal(r.output.affected, 1);
    assert.equal(r.unconfirmed, true);
  });
}

for (const [action, key, known] of [["get_agent", "agent_id", "a1"], ["get_threat", "threat_id", "t1"]] as const) {
  test(`${action}: reads one id without an approval; a comma in the id stays encoded; no match is an empty list`, async () => {
    const found = await run(action, { [key]: known });
    assert.deepEqual(Object.values(found.output)[0], [{ id: known }]);
    const comma = await run(action, { [key]: "x,y" });
    assert.match(comma.calls[0]!.path, /\?ids=x%2Cy$/);
    assert.deepEqual(Object.values(comma.output)[0], []);
  });
}

test("an empty list, a blank id or an unlisted verdict sends nothing", async () => {
  for (const [action, input] of [["disconnect_agent", { agent_ids: [] }], ["kill_threat", { threat_ids: [""] }], ["quarantine_threat", { threat_ids: ["  "] }], ["set_analyst_verdict", { threat_ids: ["t1"], verdict: "benign" }]] as const) {
    const fake = sentineloneFake({ token: TOKEN });
    const srv = await listen(fake.handler);
    const app = makeApp({ packsDir: DIR });
    app.secrets.set("S1_API_TOKEN", TOKEN);
    app.configurePack("sentinelone", { config: { base_url: srv.url }, egress_hosts: [`127.0.0.1:${srv.port}`] });
    await assert.rejects(app.engine.invokeAction(`sentinelone.${action}`, input, { run: "run_t", step: "act" }), /input_invalid/, action);
    assert.equal(fake.calls.length, 0, action);
    await srv.close();
  }
});

for (const status of [400, 403, 429, 500] as const) {
  test(`a ${status} fails the run`, async () => {
    const r = await run("disconnect_agent", { agent_ids: ["a1"] }, { failWith: status });
    assert.equal(r.state.status, "failed");
    assert.match(r.state.error ?? "", new RegExp(String(status)));
  });
}

test("a wrong token fails the run with 401", async () => {
  const r = await run("disconnect_agent", { agent_ids: ["a1"] }, {}, "wrong-token-value-0123456789");
  assert.equal(r.state.status, "failed");
  assert.match(r.state.error ?? "", /401/);
});
