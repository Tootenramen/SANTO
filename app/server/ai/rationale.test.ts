// Approval rationale proof: a well-supported proposal shows action, conclusion, findings and the evidence they cite with
// no cautions; a weak one (benign verdict, floor disagreement, no evidence, refusals) lists each caution exactly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "./agent.ts";
import type { ToolSpec } from "./agent.ts";
import type { AIProvider } from "./provider.ts";
import { proposalRationale } from "./rationale.ts";

const TOOLS: ToolSpec[] = [
  { name: "lookup_ip", description: "IP reputation", kind: "read", indicator: "ipv4", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] },
  { name: "isolate_host", description: "Isolate a host", kind: "act", indicator: "ipv4", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] },
];
const scripted = (steps: ((p: string) => unknown)[]): AIProvider => { let i = 0; return { name: "m", async complete(r) { return { text: JSON.stringify(steps[Math.min(i++, steps.length - 1)]!(r.prompt)), model: "m", provider: "m" }; } }; };
const ip = (p: string, k: number) => p.match(/\[IPV4:[0-9a-f]{8}\]/g)![k]!;

test("a supported proposal: action, conclusion, cited findings and evidence, no cautions", async () => {
  const r = await runAgent({ goal: "g", tools: TOOLS, salt: "s", context: { alert: "beacon", src_ip: "10.1.2.3", dest_ip: "203.0.113.7" }, exec: async () => ({ reputation: "malicious" }),
    provider: scripted([(p) => ({ call: { tool: "lookup_ip", args: { ip: ip(p, 1) } } }), (p) => ({ call: { tool: "isolate_host", args: { ip: ip(p, 0) } } }),
      () => ({ final: { verdict: "malicious", severity: "high", confidence: 0.9, summary: "C2 beacon to a known-bad host", citations: ["event"], findings: [{ claim: "destination is malicious", citations: ["obs-1"] }] } })]) });
  const x = proposalRationale(r, r.proposed_actions[0]!);
  assert.equal(x.action, 'isolate\\_host {"ip":"10.1.2.3"}');
  assert.equal(x.conclusion, "MALICIOUS / high / confidence 0.90: C2 beacon to a known-bad host");
  assert.deepEqual(x.supporting, ["destination is malicious (obs-1)"]);
  assert.equal(x.evidence.length, 1);
  assert.match(x.evidence[0]!, /^obs-1: lookup\\_ip \{"ip":"\\\[IPV4:[0-9a-f]{8}\\\]"\} -> \{"reputation":"malicious"\}$/);
  assert.deepEqual(x.caution, []);
  assert.match(x.text, /^Approve: isolate\\_host \{"ip":"10\.1\.2\.3"\}\nBecause: MALICIOUS/);
  assert.ok(x.text.endsWith("AI output is untrusted; the action runs with exactly the arguments shown."));
});

test("a weak proposal lists every caution", async () => {
  const r = await runAgent({ goal: "g", tools: TOOLS, salt: "s", context: { alert: "ransomware encrypting files on 10.1.2.3" }, exec: async () => ({}),
    provider: scripted([() => ({ call: { tool: "wipe_disk", args: {} } }), (p) => ({ call: { tool: "isolate_host", args: { ip: ip(p, 0) } } }),
      () => ({ final: { verdict: "benign", severity: "low", confidence: 0.5, summary: "<b>probably fine</b>", citations: ["event"] } })]) });
  const x = proposalRationale(r, r.proposed_actions[0]!);
  assert.equal(x.conclusion, "BENIGN / low / confidence 0.50: \\<b\\>probably fine\\</b\\>");
  assert.deepEqual(x.caution, [
    "low confidence (0.50)", "the AI's own verdict is benign, yet it proposes to act",
    `the deterministic rules disagree: they read malicious / ${r.floor!.severity}`,
    "no lookup result supports this; it rests on the event text alone",
    "ip is no field of the event: it is only mentioned inside text, and whoever can write that text can choose this target",
    "1 tool call(s) were refused during this investigation (possible injection)"]);
});
