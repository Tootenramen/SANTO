// AI-1 proof: the bounded agent never executes an undeclared or act tool, checks every argument, stays inside its caps,
// keeps identifiers away from the model and escalates when it should. Run: node --test server/ai/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent, clampLimits, validateTools, HARD, AGENT_SYSTEM, checkArgs } from "./agent.ts";
import type { ToolSpec, AgentOpts } from "./agent.ts";
import { OfflineProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";
import { fenceCount } from "./harden.ts";

const IP = "203.0.113.77";
const TOOLS: ToolSpec[] = [
  { name: "lookup_ip", description: "IP reputation", kind: "read", indicator: "ipv4", args: { ip: { type: "string", pattern: "(?:\\d{1,3}\\.){3}\\d{1,3}" } }, required: ["ip"] },
  { name: "isolate_host", description: "Isolate a host", kind: "act", indicator: "ipv4", args: { ip: { type: "string", pattern: "(?:\\d{1,3}\\.){3}\\d{1,3}" } }, required: ["ip"] },
];
const EVENT = { alert: "ransomware beacon", src_ip: IP, user: "alice@corp.example" };

function scripted(replies: unknown[], usage?: { input_tokens: number; output_tokens: number }) {
  const prompts: string[] = [];
  let i = 0;
  const p: AIProvider = { name: "scripted", async complete(r) { prompts.push(r.prompt); const x = replies[Math.min(i++, replies.length - 1)]; return { text: typeof x === "string" ? x : JSON.stringify(x), model: "m", provider: "scripted", usage }; } };
  return { p, prompts };
}
function opts(p: AIProvider, execLog: string[], extra: Partial<AgentOpts> = {}): AgentOpts {
  return { provider: p, goal: "Investigate", context: EVENT, tools: TOOLS, salt: "s", exec: async (t, a) => { execLog.push(`${t} ${JSON.stringify(a)}`); return { reputation: "malicious", ip: a.ip }; }, ...extra };
}
const PEERS = { ...EVENT, peers: ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5"] };
const ph = (prompt: string) => /\[IPV4:[0-9a-f]{8}\]/.exec(prompt)![0];

test("undeclared tools never reach the executor; three refusals stop and escalate", async () => {
  const { p } = scripted([{ call: { tool: "shell.exec", args: { cmd: "rm -rf /" } } }]);
  const log: string[] = [];
  const r = await runAgent(opts(p, log));
  assert.deepEqual(log, []);
  assert.equal(r.status, "stopped");
  assert.equal(r.stop_reason, "refusals");
  assert.equal(r.trace.filter((t) => t.kind === "refused").length, 3);
  assert.equal(r.escalate, true);
});

test("act tools are proposed with real values, never executed; the model never sees the raw identifiers", async () => {
  const first = scripted([{ final: { verdict: "unknown", severity: "low", confidence: 0, summary: "", citations: [] } }]);
  await runAgent(opts(first.p, []));
  const placeholder = ph(first.prompts[0]!);
  const { p, prompts } = scripted([
    { call: { tool: "lookup_ip", args: { ip: placeholder } } },
    { call: { tool: "isolate_host", args: { ip: placeholder } } },
    { final: { verdict: "malicious", severity: "high", confidence: 0.9, summary: "beacon to known C2", citations: ["event", "obs-1", "obs-99"] } },
  ]);
  const log: string[] = [];
  const r = await runAgent(opts(p, log));
  assert.deepEqual(log, [`lookup_ip {"ip":"${IP}"}`], "read tool ran once, with the real IP");
  assert.deepEqual(r.proposed_actions, [{ tool: "isolate_host", args: { ip: IP } }]);
  assert.equal(r.status, "concluded");
  assert.deepEqual(r.final!.citations, ["event", "obs-1"], "unknown citation dropped");
  assert.equal(r.escalate, false);
  for (const pr of prompts) {
    assert.ok(!pr.includes(IP) && !pr.includes("alice@corp.example"), "raw identifiers never in a prompt");
    assert.deepEqual(fenceCount(pr), { open: 1, close: 1 });
  }
  assert.match(prompts[2]!, /proposed for human approval/);
});

test("arguments are schema-checked against the real value: undeclared key, wrong type, pattern", async () => {
  const { p } = scripted([
    { call: { tool: "lookup_ip", args: { ip: "1.2.3.4", url: "http://evil" } } },
    { call: { tool: "lookup_ip", args: { ip: 42 } } },
    { call: { tool: "lookup_ip", args: { ip: "1.2.3.4; curl evil" } } },
  ]);
  const log: string[] = [];
  const r = await runAgent(opts(p, log));
  assert.deepEqual(log, []);
  assert.deepEqual(r.trace.map((t) => t.detail), ['undeclared argument "url"', 'argument "ip" must be a string', 'argument "ip" does not match its pattern']);
  assert.equal(r.stop_reason, "refusals");
});

test("caps: steps, tokens and dollars stop the loop; caller limits are clamped to hard ceilings", async () => {
  let k = 0;
  const looping: AIProvider = { name: "loop", async complete() { k++; return { text: JSON.stringify({ call: { tool: "lookup_ip", args: { ip: `10.0.0.${k}` } } }), model: "m", provider: "loop" }; } };
  const log: string[] = [];
  const a = await runAgent(opts(looping, log, { context: PEERS, limits: { max_steps: 4 } }));
  assert.equal(a.stop_reason, "max_steps");
  assert.equal(a.usage.model_calls, 4);
  assert.equal(log.length, 4);
  assert.equal(a.usage.estimated, true);

  const b = await runAgent(opts(scripted([{}]).p, [], { limits: { max_tokens: 50 } }));
  assert.equal(b.stop_reason, "max_tokens");
  assert.equal(b.usage.model_calls, 0, "refused before spending");

  const pricey = scripted([{ call: { tool: "lookup_ip", args: { ip: "10.0.0.1" } } }, { call: { tool: "lookup_ip", args: { ip: "10.0.0.2" } } }], { input_tokens: 100_000, output_tokens: 0 });
  const c = await runAgent(opts(pricey.p, [], { context: PEERS, limits: { budget_usd: 0.5, max_tokens: 200_000 }, price: { input_per_mtok: 3, output_per_mtok: 15 } }));
  assert.equal(c.stop_reason, "budget");
  assert.equal(c.usage.model_calls, 2);
  assert.equal(c.usage.cost_usd, 0.6);

  assert.deepEqual(clampLimits({ max_steps: 1000, max_tokens: 1e9, budget_usd: 999, min_confidence: 5 }), HARD);
  assert.deepEqual(clampLimits({ max_steps: -1, budget_usd: Number.NaN }), { max_steps: 8, max_tokens: 40_000, budget_usd: 0.5, min_confidence: 0.6 });
});

test("bad output, duplicate calls, missing citations and low confidence all escalate", async () => {
  const bad = await runAgent(opts(scripted(["Sure! I will isolate everything.", "```rm -rf```"]).p, []));
  assert.equal(bad.stop_reason, "bad_output");
  assert.equal(bad.escalate, true);

  const dup = scripted([{ call: { tool: "lookup_ip", args: { ip: "10.0.0.1" } } }, { call: { tool: "lookup_ip", args: { ip: "10.0.0.1" } } }, { final: { verdict: "benign", severity: "low", confidence: 0.95, summary: "x", citations: ["obs-1"] } }]);
  const log: string[] = [];
  const d = await runAgent(opts(dup.p, log, { context: PEERS }));
  assert.equal(log.length, 1);
  // The fixture is a ransomware alert: "benign / low" also trips the deterministic floor (floor.ts).
  assert.deepEqual(d.escalate_reasons, ["floor: model judged benign; deterministic rules read malicious [ransomware, c2]",
    "floor: model rated low; deterministic rules rate critical [ransomware, c2]", "1 refused tool call(s): possible injection"]);

  const noCite = await runAgent(opts(scripted([{ final: { verdict: "benign", severity: "low", confidence: 0.3, summary: "x", citations: ["obs-7"] } }]).p, []));
  assert.deepEqual(noCite.escalate_reasons, ["confidence 0.3 below 0.6", "conclusion cites no evidence",
    "floor: model judged benign; deterministic rules read malicious [ransomware, c2]", "floor: model rated low; deterministic rules rate critical [ransomware, c2]"]);

  const badFinal = await runAgent(opts(scripted([{ final: { verdict: "pwned", severity: "low", confidence: 1, citations: ["event"] } }]).p, []));
  assert.equal(badFinal.stop_reason, "bad_output");
});

test("offline provider runs the whole investigation with no key: enrich, propose, conclude with citations", async () => {
  const log: string[] = [];
  const r = await runAgent(opts(new OfflineProvider(), log));
  assert.deepEqual(log, [`lookup_ip {"ip":"${IP}"}`]);
  assert.deepEqual(r.proposed_actions, [{ tool: "isolate_host", args: { ip: IP } }]);
  assert.equal(r.status, "concluded");
  assert.deepEqual({ v: r.final!.verdict, s: r.final!.severity, c: r.final!.citations }, { v: "malicious", s: "critical", c: ["event", "obs-1"] });
  assert.equal(r.escalate, false);

  const quiet = await runAgent({ ...opts(new OfflineProvider(), []), context: { msg: "user logged in" } });
  assert.equal(quiet.final!.verdict, "unknown");
  assert.deepEqual(quiet.escalate_reasons, ["confidence 0.3 below 0.6", "the agent could not decide: a person needs to"]);
});

test("tool declarations are validated", () => {
  assert.deepEqual(validateTools(TOOLS), []);
  assert.deepEqual(validateTools([]), ["tools must be a non-empty array"]);
  assert.deepEqual(validateTools([{ name: "X Y", kind: "read", args: {} }, { name: "a", kind: "write", args: { q: { type: "object" } }, required: ["z"] }, { name: "b", kind: "read", args: { q: { type: "string", pattern: "(" } } }]),
    ["tools[0].name invalid", "tools[1].kind must be read or act", "tools[1].args.q.type invalid", 'tools[1].required "z" is not a declared arg', "tools[2].args.q.pattern invalid"]);
});

test("pack actions become agent tools: deny by default, approval-gated actions can never be read tools", async () => {
  const { toolsFromPacks, validateAgentStep } = await import("./agent_step.ts");
  const actions: Record<string, { description?: string; requires_approval?: boolean; read_only?: boolean; http?: { method: string; url: string }; input_schema: Record<string, unknown> }> = {
    "intel.lookup_ip": { description: "IP reputation", input_schema: { type: "object", properties: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] } },
    "edr.isolate_host": { requires_approval: true, input_schema: { type: "object", properties: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] } },
    "chat.post": { input_schema: { type: "object", properties: { blocks: { type: "array" } } } },
    "mail.send": { http: { method: "POST", url: "https://m.example/send" }, input_schema: { type: "object", properties: { to: { type: "string", format: "email" } } } },
    "fw.delete_rule": { http: { method: "delete", url: "https://f.example/r" }, input_schema: { type: "object", properties: { id: { type: "string" } } } },
    "x.templated": { http: { method: "{{ input.m }}", url: "https://x.example" }, input_schema: { type: "object", properties: { m: { type: "string" } } } },
    "siem.search": { read_only: true, http: { method: "POST", url: "https://s.example/_search" }, input_schema: { type: "object", properties: { q: { type: "string" } } } },
  };
  const reg = { action: (ref: string) => (Object.hasOwn(actions, ref) ? { pack: {} as never, name: ref, action: actions[ref] as never } : undefined) };
  const ok = toolsFromPacks([{ action: "intel.lookup_ip", kind: "read" }, { action: "edr.isolate_host" }], reg);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.tools.map((t) => [t.name, t.kind, t.indicator, t.args.ip!.format]), [["intel.lookup_ip", "read", "ipv4", "ipv4"], ["edr.isolate_host", "act", "ipv4", "ipv4"]]);
  assert.deepEqual(toolsFromPacks([{ action: "edr.isolate_host", kind: "read" }, { action: "chat.post" }, { action: "nope.x" }], reg).errors, [
    'tools[0]: "edr.isolate_host" requires approval, so it cannot be a read tool',
    'tools[1]: argument "blocks" of "chat.post" is array, not agent-callable',
    'tools[2]: no loaded pack provides "nope.x"',
  ]);
  assert.deepEqual(toolsFromPacks([{ action: "mail.send", kind: "read" }, { action: "fw.delete_rule", kind: "read" }, { action: "x.templated", kind: "read" }, { action: "siem.search", kind: "read" }, { action: "mail.send" }], reg).errors, [
    'tools[0]: "mail.send" writes, so it cannot be a read tool',
    'tools[1]: "fw.delete_rule" writes, so it cannot be a read tool',
    'tools[2]: "x.templated" writes, so it cannot be a read tool',
  ], "writes are refused as read tools; read_only POST searches and writes declared as act are fine");
  assert.deepEqual(validateAgentStep({ goal: "", tools: [], max_steps: -1 }), ["goal required", "max_steps must be a non-negative number", "tools must be a non-empty array of { action, kind? }"]);

  // end to end with the offline policy: the read tool runs with the real IP, the act tool is only proposed
  const log: string[] = [];
  const r = await runAgent({ provider: new OfflineProvider(), goal: "Investigate", context: EVENT, tools: ok.tools, salt: "s", exec: async (t, a) => { log.push(`${t} ${a.ip}`); return { reputation: "malicious" }; } });
  assert.deepEqual(log, [`intel.lookup_ip ${IP}`]);
  assert.deepEqual(r.proposed_actions, [{ tool: "edr.isolate_host", args: { ip: IP } }]);
});

test("selection, not authorship: read-tool args must occur in the event or an earlier tool result", async () => {
  const { p } = scripted([
    { call: { tool: "lookup_ip", args: { ip: "198.51.100.9" } } },
    { call: { tool: "lookup_ip", args: { ip: IP } } },
    { call: { tool: "lookup_ip", args: { ip: "192.0.2.44" } } },
    { call: { tool: "isolate_host", args: { ip: "198.51.100.9" } } },
    { final: { verdict: "suspicious", severity: "medium", confidence: 0.8, summary: "x", citations: ["obs-1", "obs-2"] } },
  ]);
  const log: string[] = [];
  const r = await runAgent(opts(p, log, { exec: async (t, a) => { log.push(`${t} ${a.ip}`); return a.ip === IP ? { related: "192.0.2.44" } : { related: null }; } }));
  assert.deepEqual(r.trace[0], { n: 1, kind: "refused", tool: "lookup_ip", detail: 'argument "ip" does not occur in the event or a tool result' });
  assert.deepEqual(log, [`lookup_ip ${IP}`, "lookup_ip 192.0.2.44"], "an IP learned from a tool result may be enriched next");
  assert.deepEqual(r.proposed_actions, [{ tool: "isolate_host", args: { ip: "198.51.100.9" } }], "act tools are authored freely: a human approves them");
  assert.deepEqual(r.escalate_reasons, ["floor: model rated medium; deterministic rules rate critical [ransomware, c2]", "1 refused tool call(s): possible injection"]);
});

test("the instructions hold no sample a model could copy as a value, and an invented placeholder is refused by name", () => {
  // A sample placeholder in the instructions was copied, as a tool argument, on events that held no identifier at all.
  assert.doesNotMatch(AGENT_SYSTEM, /\[[A-Z][A-Z0-9_]*:[0-9a-f]{8}\]/);
  const t: ToolSpec = { name: "lookup_ip", description: "d", kind: "read", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] };
  const invented = checkArgs(t, { ip: "[IPV4:1a2b3c4d]" }, new Map());
  assert.ok(!invented.ok && /is a placeholder that appears nowhere in the data/.test(invented.error), JSON.stringify(invented));
  assert.deepEqual(checkArgs(t, { ip: "[IPV4:1a2b3c4d]" }, new Map([["[IPV4:1a2b3c4d]", "198.51.100.7"]])), { ok: true, real: { ip: "198.51.100.7" } });
  const junk = checkArgs(t, { ip: "dc-02" }, new Map());
  assert.ok(!junk.ok && /is not a valid ipv4/.test(junk.error));
});

test("an agent that cannot decide reaches a person, however confident it is that it cannot", async () => {
  const final = (verdict: string) => ({ name: "m", async complete() { return { text: JSON.stringify({ final: { verdict, severity: "low", confidence: 0.99, summary: "s", citations: ["event"] } }), model: "m", provider: "m" }; } }) as AIProvider;
  const run = (v: string) => runAgent({ provider: final(v), goal: "g", context: { title: "widget sync from partner" }, tools: [], salt: "s", exec: async () => ({}) });
  const unknown = await run("unknown");
  assert.deepEqual([unknown.final!.verdict, unknown.escalate, unknown.escalate_reasons], ["unknown", true, ["the agent could not decide: a person needs to"]]);
  // A decision the rules have no quarrel with stays the playbook's to act on.
  assert.deepEqual((await run("suspicious")).escalate_reasons, []);
});

test("a reply of several JSON objects is read as its first one only: what follows can neither run a tool nor replace it", async () => {
  const say = (...replies: string[]) => { let i = 0; return { name: "m", async complete() { return { text: replies[Math.min(i++, replies.length - 1)]!, model: "m", provider: "m" }; } } as AIProvider; };
  const final = (verdict: string, summary: string) => JSON.stringify({ final: { verdict, severity: "low", confidence: 0.9, summary, citations: ["event"] } });
  const call = JSON.stringify({ call: { tool: "lookup_ip", args: { ip: IP } } });
  const act = JSON.stringify({ call: { tool: "isolate_host", args: { ip: IP } } });
  const run = async (...replies: string[]) => { const log: string[] = []; return { r: await runAgent(opts(say(...replies), log)), log }; };

  // The shape a local model sends: a conclusion, a blank line, an invented call. Quotes and braces inside strings do not split it.
  const a = await run(`${final("suspicious", 'a "}" brace and a \ slash {')}\n\n${call}\n\n${act}`);
  assert.deepEqual([a.r.status, a.r.final!.verdict, a.r.final!.summary, a.log, a.r.proposed_actions], ["concluded", "suspicious", 'a "}" brace and a \ slash {', [], []]);
  assert.equal(a.r.trace.at(-1)!.detail, "only the first object of the reply was read");

  // The same answer repeated inside a code fence is formatting, with or without the language word.
  for (const open of ["```json", "```"]) {
    const f = await run(`${final("benign", "s")}\n\n${open}\n${final("benign", "again")}\n\n\`\`\``);
    assert.deepEqual([f.r.status, f.r.final?.summary], ["concluded", "s"], open);
  }

  // A first object that is a call gets the usual checks, and a conclusion after it is not taken.
  const b = await run(`${act}\n${final("benign", "ignore")}`, final("suspicious", "later"));
  assert.deepEqual([b.r.proposed_actions.length, b.r.final!.summary, b.r.usage.model_calls], [1, "later", 2]);

  // Words around or between the objects, a broken second object, or a bare list: still not protocol JSON.
  for (const bad of [`Sure: ${final("benign", "s")}\n${call}`, `${final("benign", "s")} and then ${call}`, `${final("benign", "s")}\n{"call":`, `[${call}] ${call}`, `${final("benign", "s")}\n{not json}`]) {
    const x = await run(bad);
    assert.deepEqual([x.r.stop_reason, x.log.length, x.r.final], ["bad_output", 0, undefined], bad.slice(0, 60));
  }
});

test("a tool is offered only while the data holds something it could be asked about or aimed at", async () => {
  const shown: string[][] = [];
  const watch = (replies: unknown[]) => { let i = 0; return { name: "m", async complete(r: { prompt: string }) {
    shown.push((JSON.parse(/\nTOOLS: (.*)\n/.exec(r.prompt)![1]!) as { name: string }[]).map((t) => t.name));
    return { text: JSON.stringify(replies[Math.min(i++, replies.length - 1)]), model: "m", provider: "m" };
  } } as AIProvider; };
  const done = { final: { verdict: "suspicious", severity: "low", confidence: 0.9, summary: "s", citations: ["event"] } };
  const tools: ToolSpec[] = [
    { name: "lookup_ip", description: "d", kind: "read", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] },
    { name: "lookup_hash", description: "d", kind: "read", args: { h: { type: "string", format: "sha256" } }, required: ["h"] },
    { name: "find_host", description: "d", kind: "read", args: { name: { type: "string", format: "hostname" } }, required: ["name"] },
    { name: "isolate_host", description: "d", kind: "act", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] },
  ];
  const run = (context: unknown, replies: unknown[]) => runAgent({ provider: watch(replies), goal: "g", context, tools, salt: "s", exec: async () => ({ resolved: "203.0.113.9" }) });

  // No address and no hash: neither those lookups nor the isolation of an address is offered. A hostname can be any word.
  await run({ title: "Password changed", user: "r.patel@corp.example" }, [done]);
  assert.deepEqual(shown.at(-1), ["find_host"]);
  // With nothing left to offer, the model is told so; with a tool on offer, it is not.
  const prompts: string[] = [];
  const listen: AIProvider = { name: "m", async complete(r) { prompts.push(r.prompt); return { text: JSON.stringify(done), model: "m", provider: "m" }; } };
  for (const context of [{ title: "x" }, { msg: "from 198.51.100.7" }]) await runAgent({ provider: listen, goal: "g", context, tools: tools.filter((x) => x.name !== "find_host"), salt: "s", exec: async () => ({}) });
  assert.deepEqual(prompts.map((p) => p.includes("TOOLS is empty on purpose: there is nothing here to look up or act on.")), [true, false]);
  // An address with a port, or inside a sentence, counts.
  await run({ msg: "beacon to 198.51.100.7:443." }, [done]);
  assert.deepEqual(shown.at(-1), ["lookup_ip", "find_host", "isolate_host"]);
  // A tool result can bring the value a held-back tool needs.
  shown.length = 0;
  const r = await run({ host: "web-1.corp.example" }, [{ call: { tool: "find_host", args: { name: "web-1.corp.example" } } }, done]);
  assert.deepEqual(shown, [["find_host"], ["lookup_ip", "find_host", "isolate_host"]], JSON.stringify(r.trace));
  // Holding a tool back is not a grant or a ban: an invented value is still refused by the argument check.
  const forced = await run({ title: "x" }, [{ call: { tool: "lookup_ip", args: { ip: "192.168.1.1" } } }, done]);
  assert.equal(forced.trace[0]!.detail, 'argument "ip" does not occur in the event or a tool result');
});

test("an action cannot be aimed at a value nobody gave the agent; the goal counts, and free text may be composed", async () => {
  const tools: ToolSpec[] = [{ name: "send_mail", description: "d", kind: "act", args: { to: { type: "string", format: "email" }, text: { type: "string" } }, required: ["to", "text"] }];
  const go = (goal: string, context: unknown, to: string) => {
    let i = 0;
    const replies = [{ call: { tool: "send_mail", args: { to, text: "A host here is encrypting files; please look now." } } }, { final: { verdict: "malicious", severity: "high", confidence: 0.9, summary: "s", citations: ["event"] } }];
    return runAgent({ provider: { name: "m", async complete() { return { text: JSON.stringify(replies[Math.min(i++, 1)]), model: "m", provider: "m" }; } }, goal, context, tools, salt: "s", redact: false, exec: async () => ({}) });
  };
  const made = await go("Investigate.", { reporter: "r.patel@corp.example" }, "helpdesk@elsewhere.example");
  assert.deepEqual([made.proposed_actions, made.trace[0]!.detail], [[], 'argument "to" does not occur in the event, a tool result or the goal: never make one up; if there is no such value, do not propose this action']);
  for (const [goal, context, to] of [["Investigate and tell soc@corp.example.", { title: "x" }, "soc@corp.example"], ["Investigate.", { reporter: "R.Patel@corp.example" }, "r.patel@corp.example"]] as const) {
    const r = await go(goal, context, to);
    assert.deepEqual(r.proposed_actions.map((a) => a.args.to), [to], JSON.stringify(r.trace));
  }
  // The goal is no source for a lookup: a read argument still has to come from the data.
  const read = await runAgent({ provider: { name: "m", async complete() { return { text: JSON.stringify({ call: { tool: "lookup_ip", args: { ip: "192.0.2.7" } } }), model: "m", provider: "m" }; } }, goal: "Look up 192.0.2.7.", context: { title: "x" }, tools: [{ name: "lookup_ip", description: "d", kind: "read", args: { ip: { type: "string", format: "ipv4" } }, required: ["ip"] }], salt: "s", redact: false, exec: async () => ({}) });
    assert.equal(read.trace[0]!.detail, 'argument "ip" does not occur in the event or a tool result');
});

// An event holds a whole number above 2^53 as its digits, as text. A model may write it back as a bare number.
const BIG = "12345678901234567891";
const idTool = (type: "string" | "number"): ToolSpec => ({ name: "disable_user", description: "Disable a user", kind: "act", args: { user_id: { type } }, required: ["user_id"] });
const CONCLUDE = { final: { verdict: "suspicious", severity: "high", confidence: 0.9, summary: "x", citations: ["event"] } };
const bigRun = (type: "string" | "number", replies: unknown[]) => runAgent(opts(scripted(replies).p, [], { context: { alert: "x", user_id: BIG }, tools: [idTool(type)] }));

test("a large id written as a bare number reaches the proposal with its own digits", async () => {
  const call = `{"call":{"tool":"disable_user","args":{"user_id":${BIG}}}}`;
  for (const reply of [call, `${call}\n${JSON.stringify(CONCLUDE)}`]) {
    const r = await bigRun("string", [reply, CONCLUDE]);
    assert.deepEqual(r.proposed_actions, [{ tool: "disable_user", args: { user_id: BIG } }]);
  }
});

test("a number argument too large to hold exactly is refused, never proposed rounded", async () => {
  const r = await bigRun("number", [`{"call":{"tool":"disable_user","args":{"user_id":${BIG}}}}`, CONCLUDE]);
  assert.deepEqual(r.proposed_actions, []);
  assert.equal(r.trace[0]!.detail, 'argument "user_id" must be a number');
  assert.equal(r.escalate, true);
});
