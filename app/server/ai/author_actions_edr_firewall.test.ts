// Say it and it builds it, for Cortex XDR and FortiGate: a named tool and action become one connector step behind an approval,
// a target is never guessed, and a tool that only reads (Proofpoint TAP) never becomes an action step.
import test from "node:test";
import assert from "node:assert/strict";
import { offlineDraft, approvalGaps } from "./author.ts";
import { validateWorkflow } from "../engine/engine.ts";
import { makeApp } from "../../tests/helpers.ts";

const shape = (...p: string[]) => Object.fromEntries(p.map((x) => [`$.${x}`, ["string"]]));

test("the Cortex XDR and FortiGate drafts name the one field each target comes from, in the approval and the step", () => {
  const app = makeApp();
  try {
    for (const [say, field, action, input] of [
      ["Open a case, ask me, then contain the host with Cortex XDR.", "endpoint_id", "cortex_xdr.isolate_endpoint", "endpoint_id"],
      ["Ask me, then block the IP in FortiGate.", "srcip", "fortigate.create_address", "ip"],
    ] as const) {
      const w = offlineDraft(say, "hk_1", shape(field)).workflow;
      const step = w.steps.find((s) => s.type === "action")!;
      assert.equal(step.action, action, say);
      assert.equal(JSON.stringify(step.input), JSON.stringify({ [input]: `{{ event.body.${field} }}` }), say);
      assert.ok(String(w.steps.find((s) => s.type === "approval")!.message).includes(`event.body.${field}, 'MISSING'`), say);
      assert.deepEqual([...validateWorkflow(w, app.packs), ...approvalGaps(w.steps)], [], say);
    }
  } finally { app.db.close(); }
});

test("no field, two fields, 'do not', or a read-only tool writes no action step", () => {
  for (const [say, s] of [
    ["ask me, then isolate the endpoint in Cortex XDR", shape("host")],
    ["ask me, then isolate the endpoint in Cortex XDR", shape("a.endpoint_id", "b.endpoint_id")],
    ["ask me, then block the IP in FortiGate", shape("address")],
    ["ask me, then block the sender in Proofpoint", shape("sender")],
  ] as const) {
    const d = offlineDraft(say, "hk_1", s);
    assert.ok(!d.workflow.steps.some((x) => x.type === "action"), say);
  }
  assert.ok(!offlineDraft("Open a case but do not isolate anything in Cortex XDR", "hk_1", shape("endpoint_id")).workflow.steps.some((x) => x.type === "action"));
});
