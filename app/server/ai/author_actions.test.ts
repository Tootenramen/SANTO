// Say it and it builds it: a named tool and action become a connector step behind an approval, and a target is never guessed.
import test from "node:test";
import assert from "node:assert/strict";
import { offlineDraft, approvalGaps } from "./author.ts";
import { validateWorkflow } from "../engine/engine.ts";
import { makeApp } from "../../tests/helpers.ts";

const shape = (...p: string[]) => Object.fromEntries(p.map((x) => [`$.${x}`, ["string"]]));
const CASES: [string, string[], string][] = [
  ["When SentinelOne sees a threat, open a case, ask me, then disconnect the machine.", ["agentRealtimeInfo.agentId"], "sentinelone.disconnect_agent"],
  ["Open a case, ask me, then contain the host with CrowdStrike.", ["device.device_id"], "crowdstrike.contain_host"],
  ["Open a case, ask me, then block the URL in Zscaler.", ["url"], "zscaler.block_urls"],
  ["Open a case, ask me, then isolate the endpoint in Cortex XDR.", ["endpoint_id"], "cortex_xdr.isolate_endpoint"],
  ["Open a case, ask me, then block the address in FortiGate.", ["source_ip"], "fortigate.create_address"],
  ["Open a case, ask me, then disable the account in Active Directory.", ["identity_id", "account_id"], "active_directory.disable_account"],
  ["Open a case, ask me, then sign that account out of Okta.", ["user_id"], "okta.clear_sessions"],
  ["Open a case, ask me, then sign that account out of Entra.", ["userPrincipalName"], "entra_id.revoke_sessions"],
];

test("each named action is drafted after an approval that names its target, and the draft is valid with the shipped packs", () => {
  const app = makeApp();
  try {
    for (const [say, fields, action] of CASES) {
      const w = offlineDraft(say, "hk_1", shape(...fields)).workflow;
      assert.deepEqual(w.steps.map((s) => s.type), ["case", "approval", "action"], say);
      assert.equal(w.steps[2]!.action, action, say);
      for (const f of fields) assert.ok(String(w.steps[1]!.message).includes(`event.body.${f}, 'MISSING'`), say);
      assert.deepEqual([...validateWorkflow(w, app.packs), ...approvalGaps(w.steps)], [], say);
    }
  } finally { app.db.close(); }
});

test("an approval is added even when the person did not ask for one", () => {
  const w = offlineDraft("Block the url in Zscaler", "hk_1", shape("url")).workflow;
  assert.deepEqual(w.steps.map((s) => s.type), ["approval", "action"]);
});

test("no field, two fields, or no tool named writes no action and says so; 'do not' writes none either", () => {
  for (const [say, s] of [
    ["ask me, then block the URL in Zscaler", shape("host")],
    ["ask me, then block the URL in Zscaler", shape("a.url", "b.url")],
    ["ask me, then disconnect the machine", shape("agentId")],
  ] as const) {
    const d = offlineDraft(say, "hk_1", s);
    assert.ok(!d.workflow.steps.some((x) => x.type === "action"), say);
    assert.ok(d.notes.some((n) => /not written|wrote no step/.test(n)), say);
  }
  assert.ok(!offlineDraft("Open a case but do not block anything in Zscaler", "hk_1", shape("url")).workflow.steps.some((x) => x.type === "action"));
});
