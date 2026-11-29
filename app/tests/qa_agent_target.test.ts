// QA on ai's 0cecaf3 ("an action cannot be aimed at a value nobody gave the agent"). The check was a substring match, so a
// piece of a longer value counted as the value: another mailbox, or another address. ai closed that (c92b458, 7597eb7).
// Open: the same rule now also refuses a domain read out of a sender's address. server/ai is ai's.
import test from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../server/ai/agent.ts";

async function proposed(format: string, context: unknown, to: string): Promise<string[]> {
  const replies = [{ call: { tool: "act_on", args: { to } } }, { final: { verdict: "malicious", severity: "high", confidence: 0.9, summary: "s", citations: ["event"] } }];
  let i = 0;
  const r = await runAgent({ provider: { name: "m", async complete() { return { text: JSON.stringify(replies[Math.min(i++, 1)]), model: "m", provider: "m" }; } }, goal: "Investigate.", context,
    tools: [{ name: "act_on", description: "d", kind: "act", args: { to: { type: "string", format: format as "email" } }, required: ["to"] }], salt: "s", redact: false, exec: async () => ({}) });
  return r.proposed_actions.map((a) => String(a.args.to));
}

test("qa agent target: control, the whole value from the event can be aimed at", async () => {
  assert.deepEqual(await proposed("email", { reporter: "r.patel@corp.example" }, "r.patel@corp.example"), ["r.patel@corp.example"]);
  assert.deepEqual(await proposed("ipv4", { msg: "beacon to 198.51.100.7:443." }, "198.51.100.7"), ["198.51.100.7"]);
});

test("qa agent target: a piece of a longer value is not that value", async () => {
  assert.deepEqual(await proposed("email", { reporter: "r.patel@corp.example" }, "patel@corp.example"), []);
  assert.deepEqual(await proposed("ipv4", { src_ip: "110.0.0.12" }, "10.0.0.1"), []);
});

test("qa agent target: the sender's domain is something to act on, though the event only has the address", { todo: "ai: isKnown wants a whole token and '@' comes before it" }, async () => {
  assert.deepEqual(await proposed("hostname", { sender: "billing@evil-invoices.example" }, "evil-invoices.example"), ["evil-invoices.example"]);
});
