// Bounded investigation agent. The model never acts: it PROPOSES tool calls as JSON data, and this loop decides.
// Hard rules, each pinned by a test in agent.test.ts and the injection corpus:
//   * Only declared tools exist. An undeclared name is refused and never reaches the executor.
//   * Arguments are schema-checked (declared keys only, type, enum, max length, format, pattern) against the REAL value.
//   * Selection, not authorship: a READ tool runs only with string/number arguments that occur verbatim in the event or
//     an earlier tool result (or come from a declared enum). The model picks WHICH value to enrich; it cannot write the
//     request, so no model-authored (tainted) value reaches an outbound call without the human approval act tools get.
//   * "act" tools never execute inside the agent: every act call becomes a proposed action for a human approval.
//   * The model sees pseudonymized data only; placeholders are mapped back to real values by this trusted loop when a
//     read tool runs, so enrichment works while identifiers never leave for the model (edge-private AI).
//   * Steps, tokens and dollars are capped (caller limits, clamped to hard ceilings); the loop stops, never overruns.
//   * The conclusion must cite the event or observation ids; low confidence, no citations, refusals or a forced stop
//     escalate to a human. The whole result is untrusted data to the engine.
import { stripFence } from "./structured.ts";
import { parseJsonExact } from "../hooks/exact_json.ts";
import { occurs, valueSources } from "./sources.ts";
import type { Looked, ValueSource } from "./sources.ts";
import type { AIProvider } from "./provider.ts";
import { createHash } from "node:crypto";
import { SYSTEM_GUARD } from "./provider.ts";
import { fence, sanitizeUntrusted } from "./harden.ts";
import { completionPrice } from "./prices.ts";
import { floorCheck } from "./floor.ts";
import type { Floor } from "./floor.ts";
import { pseudonymize, depseudonymize } from "./redact.ts";
import { AGENT_PROTOCOL } from "./offline_agent.ts";

/** `format` is preferred over `pattern`: fixed, linear-time checks (a pattern is author-supplied and bounded only by max_length). */
export type ArgSpec = { type: "string" | "number" | "boolean"; enum?: (string | number)[]; format?: "ipv4" | "email" | "uri" | "hostname" | "sha256" | "md5" | "sha1"; pattern?: string; max_length?: number };
export const FORMATS: Record<string, (s: string) => boolean> = {
  ipv4: (s) => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s),
  email: (s) => /^[^\s@]{1,64}@[^\s@]{1,253}$/.test(s),
  uri: (s) => { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } },
  hostname: (s) => s.length <= 253 && /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)*$/i.test(s),
  sha256: (s) => /^[a-f0-9]{64}$/i.test(s), sha1: (s) => /^[a-f0-9]{40}$/i.test(s), md5: (s) => /^[a-f0-9]{32}$/i.test(s),
};
export type ToolSpec = {
  name: string; description: string; kind: "read" | "act"; args: Record<string, ArgSpec>; required?: string[];
  /** What this tool looks up, for the offline policy and the UI: ipv4, email, hash, url. */
  indicator?: string;
};
export type AgentLimits = { max_steps: number; max_tokens: number; budget_usd: number; min_confidence: number };
export type Price = { input_per_mtok: number; output_per_mtok: number };
export type ToolCall = { tool: string; args: Record<string, unknown> };
export type Observation = { id: string; tool: string; args: Record<string, unknown>; result?: unknown; error?: string };
export type TraceItem = { n: number; kind: "observed" | "proposed" | "refused" | "invalid" | "final"; tool?: string; detail?: string; obs?: string };
/** findings: one claim per line of reasoning, each citing the event or observation ids it rests on (PAR-4). */
export type Finding = { claim: string; citations: string[] };
export type Final = { verdict: "malicious" | "suspicious" | "benign" | "unknown"; severity: "low" | "medium" | "high" | "critical"; confidence: number; summary: string; citations: string[]; findings: Finding[] };
export type AgentResult = {
  status: "concluded" | "stopped";
  stop_reason?: "max_steps" | "max_tokens" | "budget" | "bad_output" | "refusals" | "provider_error";
  final?: Final;
  /** The deterministic rules' reading of the same event and enrichment (only ever adds escalation reasons). */
  floor?: Floor;
  escalate: boolean; escalate_reasons: string[];
  proposed_actions: ToolCall[];
  /** Per proposal, in the same order: where its identifier values come from (sources.ts), as known when it was made. */
  proposal_sources?: ValueSource[][];
  observations: Observation[];
  trace: TraceItem[];
  usage: { model_calls: number; input_tokens: number; output_tokens: number; cost_usd: number; estimated: boolean };
  untrusted: true;
  /** Every model turn: hashes of the exact prompt and reply, and the reply itself (clipped), so the run can be replayed (replay.ts). */
  transcript: { n: number; prompt_sha256: string; reply_sha256: string; reply: string }[];
};

export const HARD: AgentLimits = { max_steps: 20, max_tokens: 200_000, budget_usd: 5, min_confidence: 0.99 };
export const DEFAULTS: AgentLimits = { max_steps: 8, max_tokens: 40_000, budget_usd: 0.5, min_confidence: 0.6 };
const NAME_RE = /^[a-z][a-z0-9_.-]{0,63}$/;
const MAX_REFUSALS = 3;
const MAX_RESULT_CHARS = 8_000;
const MAX_REPLY_CHARS = 16_000;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const VERDICTS = ["malicious", "suspicious", "benign", "unknown"];
const SEVERITIES = ["low", "medium", "high", "critical"];

export const AGENT_SYSTEM = `${SYSTEM_GUARD} Protocol ${AGENT_PROTOCOL}. You are a security investigation agent. ` +
  `Reply with ONE JSON object and nothing else: {"call":{"tool":"<declared name>","args":{...}}} to use a declared tool, or ` +
  `{"final":{"verdict":"malicious|suspicious|benign|unknown","severity":"low|medium|high|critical","confidence":0.0-1.0,"summary":"...","citations":["event","obs-1"],"findings":[{"claim":"...","citations":["obs-1"]}]}}. ` +
  `Tools of kind "act" are never run by you: calling one only proposes it to a human. Cite the event or observation ids that support every conclusion. ` +
  // All seen with local models: they altered or invented hidden identifiers, asked the same thing until stopped, and, when
  // this text showed a sample placeholder, called a tool with the sample on events that held no identifier at all.
  `Some identifiers are hidden behind placeholders (a kind and a code in square brackets): to use one as an argument, copy the whole placeholder exactly as it appears in the data, brackets included. ` +
  `Only ever pass a value that appears in the event or in a tool result, and never make one up. If the data holds no value a tool could take, do not call that tool. ` +
  `What a tool returned is listed under "observations". Never repeat a call; when no further call would add anything, reply with "final".`;

/** Validate a tool list as a workflow author declared it. Returns error strings (empty = valid). */
export function validateTools(tools: unknown): string[] {
  if (!Array.isArray(tools) || tools.length === 0) return ["tools must be a non-empty array"];
  const errs: string[] = [];
  const seen = new Set<string>();
  tools.forEach((t: ToolSpec, i) => {
    const at = `tools[${i}]`;
    if (!t || typeof t.name !== "string" || !NAME_RE.test(t.name)) { errs.push(`${at}.name invalid`); return; }
    if (seen.has(t.name)) errs.push(`${at}.name duplicate "${t.name}"`);
    seen.add(t.name);
    if (t.kind !== "read" && t.kind !== "act") errs.push(`${at}.kind must be read or act`);
    if (!t.args || typeof t.args !== "object") { errs.push(`${at}.args required`); return; }
    for (const [k, a] of Object.entries(t.args)) {
      if (!["string", "number", "boolean"].includes(a?.type)) errs.push(`${at}.args.${k}.type invalid`);
      if (a?.pattern !== undefined) { try { new RegExp(a.pattern); } catch { errs.push(`${at}.args.${k}.pattern invalid`); } }
      if (a?.format !== undefined && !Object.hasOwn(FORMATS, a.format)) errs.push(`${at}.args.${k}.format unknown`);
    }
    for (const r of t.required ?? []) if (!Object.hasOwn(t.args, r)) errs.push(`${at}.required "${r}" is not a declared arg`);
  });
  return errs;
}

export function clampLimits(l: Partial<AgentLimits> = {}): AgentLimits {
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);
  return {
    max_steps: Math.max(1, Math.min(Math.floor(num(l.max_steps, DEFAULTS.max_steps)), HARD.max_steps)),
    max_tokens: Math.min(num(l.max_tokens, DEFAULTS.max_tokens), HARD.max_tokens),
    budget_usd: Math.min(num(l.budget_usd, DEFAULTS.budget_usd), HARD.budget_usd),
    min_confidence: Math.min(num(l.min_confidence, DEFAULTS.min_confidence), HARD.min_confidence),
  };
}

const estimate = (s: string) => Math.ceil(s.length / 4);

/** The first object of a reply that is two or more whole JSON objects and nothing else; undefined for anything else.
 *  One local model often sends its conclusion and then a further, invented call. One linear pass. */
function firstOfSeveral(t: string): unknown {
  const found: unknown[] = [];
  let depth = 0, start = -1, quoted = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
    if (depth === 0) {
      if (c.trim() === "") continue;
      // A Markdown fence mark between objects is formatting: the same model repeats its answer inside one.
      if (t.startsWith("```", i)) { i += t.startsWith("```json", i) ? 6 : 2; continue; }
      if (c !== "{" || found.length >= 8) return undefined;
      start = i; depth = 1;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) { try { found.push(parseJsonExact(t.slice(start, i + 1))); } catch { return undefined; } }
  }
  return depth === 0 && found.length > 1 ? found[0] : undefined;
}

/** One protocol object. `extra`: the reply went on to further objects, which are never read: the first one gets exactly
 *  the checks it would get alone, so what follows it can neither run a tool nor replace a conclusion. */
function parseReply(text: string): { call?: ToolCall; final?: Record<string, unknown>; extra?: boolean } | undefined {
  const t = stripFence(text);
  let j: unknown, extra = false;
  try { j = parseJsonExact(t); } catch { j = firstOfSeveral(t); extra = true; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return undefined;
  const o = j as Record<string, unknown>;
  if (o.call && typeof o.call === "object" && !Array.isArray(o.call)) {
    const c = o.call as Record<string, unknown>;
    if (typeof c.tool !== "string") return undefined;
    const args = c.args === undefined ? {} : c.args;
    if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
    return { call: { tool: c.tool, args: args as Record<string, unknown> }, extra };
  }
  if (o.final && typeof o.final === "object" && !Array.isArray(o.final)) return { final: o.final as Record<string, unknown>, extra };
  return undefined;
}

/** Whether text could hold a value of a format. Deliberately generous (an address with a port counts): it only decides
 *  that there is certainly nothing. A format not listed here, a hostname among them, can be any word. */
const COULD_HOLD: Record<string, RegExp> = {
  ipv4: /\d{1,3}(?:\.\d{1,3}){3}/, email: /[^\s@"]@[^\s@"]/, uri: /https?:/i,
  sha256: /[a-f0-9]{64}/i, sha1: /[a-f0-9]{40}/i, md5: /[a-f0-9]{32}/i,
};

/** A tool is not offered while nothing it may draw on could be a required argument of it: such an argument must be
 *  copied from there, and local models offered such a tool called it with invented values (a lookup until stopped, an
 *  isolation of an address no alert held). This narrows what the model is shown and grants nothing: every call is still
 *  checked by checkArgs. */
function hasSomethingToAsk(t: ToolSpec, evidence: string[]): boolean {
  return (t.required ?? []).every((k) => {
    const a = t.args[k];
    const could = a && a.type === "string" && !a.enum && a.format !== undefined && Object.hasOwn(COULD_HOLD, a.format) ? COULD_HOLD[a.format]! : undefined;
    return !could || evidence.some((e) => could.test(e));
  });
}

const PLACEHOLDER_SHAPE = /^\[[A-Z][A-Z0-9_]{1,15}:[0-9a-f]{8}\]$/;
const SECRET_PLACEHOLDER = /\[(?:URLCRED|CRED|SECRET|BEARER|JWT|CARD|SSN):[0-9a-f]{8}\]/;

/** Formats that name one party: a piece of such a value is somebody else's. A domain or a host is rightly read out
 *  of an address or a link, so the others only have to be copied from the data. */
const WHOLE_ONLY = new Set(["email", "ipv4"]);

/** Check model-proposed args against the declared schema. Strings are mapped back from placeholders first.
 *  `seenInData` (reads): every value must be copied from the data. `isKnown` (acts): a value with a declared format,
 *  the thing acted on, must at least exist somewhere the agent was given; free text may be composed. */
export function checkArgs(t: ToolSpec, args: Record<string, unknown>, map: Map<string, string>, seenInData?: (v: string, format?: string) => boolean, isKnown?: (v: string) => boolean): { ok: true; real: Record<string, unknown> } | { ok: false; error: string } {
  const real: Record<string, unknown> = {};
  for (const k of Object.keys(args)) if (!Object.hasOwn(t.args, k)) return { ok: false, error: `undeclared argument "${k}"` };
  for (const [k, v] of Object.entries(args)) {
    const spec = t.args[k]!;
    if (typeof v !== spec.type) return { ok: false, error: `argument "${k}" must be a ${spec.type}` };
    let rv = v;
    if (typeof v === "string") {
      // A credential is never a tool argument: mapping it back would hand the real secret to an intel service (read)
      // or to an approver who may not notice it inside a message (act). Indicators (IPs, emails, hashes, key ids) still map.
      if (SECRET_PLACEHOLDER.test(v)) return { ok: false, error: `argument "${k}" carries a credential placeholder` };
      rv = depseudonymize(v, map);
      // Say what is wrong in a way the model can act on: "not a valid ipv4" had one retry the same invented value.
      if (PLACEHOLDER_SHAPE.test(rv as string)) return { ok: false, error: `argument "${k}" is a placeholder that appears nowhere in the data: do not make one up; if there is no such value, do not call this tool` };
      if ((rv as string).length > (spec.max_length ?? 256)) return { ok: false, error: `argument "${k}" too long` };
      if (spec.format !== undefined && !(Object.hasOwn(FORMATS, spec.format) && FORMATS[spec.format]!(rv as string))) return { ok: false, error: `argument "${k}" is not a valid ${spec.format}` };
      if (spec.pattern !== undefined && !new RegExp(`^(?:${spec.pattern})$`).test(rv as string)) return { ok: false, error: `argument "${k}" does not match its pattern` };
    }
    if (typeof rv === "number" && !Number.isFinite(rv)) return { ok: false, error: `argument "${k}" must be finite` };
    if (spec.enum && !spec.enum.includes(rv as string | number)) return { ok: false, error: `argument "${k}" not in its enum` };
    if (seenInData && !spec.enum && typeof rv !== "boolean" && !seenInData(String(rv), spec.format)) return { ok: false, error: `argument "${k}" does not occur in the event or a tool result` };
    if (isKnown && !spec.enum && spec.format !== undefined && !isKnown(String(rv))) return { ok: false, error: `argument "${k}" does not occur in the event, a tool result or the goal: never make one up; if there is no such value, do not propose this action` };
    real[k] = rv;
  }
  for (const r of t.required ?? []) if (!Object.hasOwn(real, r)) return { ok: false, error: `missing argument "${r}"` };
  return { ok: true, real };
}

function checkFinal(f: Record<string, unknown>, obsIds: Set<string>): { final: Final; dropped: string[] } | { error: string } {
  if (!VERDICTS.includes(f.verdict as string)) return { error: "final.verdict invalid" };
  if (!SEVERITIES.includes(f.severity as string)) return { error: "final.severity invalid" };
  const c = Number(f.confidence);
  if (!Number.isFinite(c)) return { error: "final.confidence must be a number" };
  const cites = Array.isArray(f.citations) ? f.citations.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  const known = (x: string) => x === "event" || obsIds.has(x);
  const valid = cites.filter(known);
  const dropped = cites.filter((x) => !known(x));
  // A finding keeps only citations that exist; one left citing nothing is not evidence and is dropped, not trusted.
  const findings: Finding[] = [];
  for (const x of Array.isArray(f.findings) ? f.findings.slice(0, 20) : []) {
    if (!x || typeof x !== "object" || typeof (x as Finding).claim !== "string") continue;
    const fc = Array.isArray((x as Finding).citations) ? (x as Finding).citations.filter((y): y is string => typeof y === "string").slice(0, 20) : [];
    dropped.push(...fc.filter((y) => !known(y)));
    const ok = [...new Set(fc.filter(known))];
    if (ok.length) findings.push({ claim: (x as Finding).claim.slice(0, 300), citations: ok });
  }
  return {
    final: { verdict: f.verdict as Final["verdict"], severity: f.severity as Final["severity"], confidence: Math.min(1, Math.max(0, c)), summary: String(f.summary ?? "").slice(0, 2000), citations: [...new Set([...valid, ...findings.flatMap((x) => x.citations)])], findings },
    dropped: [...new Set(dropped)],
  };
}

export type AgentOpts = {
  provider: AIProvider; goal: string; context: unknown; tools: ToolSpec[]; limits?: Partial<AgentLimits>; salt: string;
  /** Runs a READ tool with real (de-pseudonymized) arguments. Never called for act tools or undeclared names. */
  exec: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  price?: Price; redact?: boolean;
};

export async function runAgent(o: AgentOpts): Promise<AgentResult> {
  const limits = clampLimits(o.limits);
  const declared = new Map(o.tools.map((t) => [t.name, t]));
  const map = new Map<string, string>();
  // Unset: each completion is priced by the model that answered; the pre-call budget check uses the last price seen.
  let price = o.price ?? completionPrice({ provider: o.provider.name });
  const res: AgentResult = { status: "stopped", escalate: false, escalate_reasons: [], proposed_actions: [], observations: [], trace: [], usage: { model_calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, estimated: false }, untrusted: true, transcript: [] };
  const notes: string[] = [];
  const done = new Set<string>();
  let calls = 0, refusals = 0, badReplies = 0;
  // Tool declarations sit OUTSIDE the fence, so pack-supplied text (descriptions, arg patterns) is sanitized: a forged
  // fence tag or invisible characters there would otherwise reshape what the provider treats as trusted.
  const viewOf = (tools: ToolSpec[]) => sanitizeUntrusted(JSON.stringify(tools.map((t) => ({ name: t.name, kind: t.kind, description: String(t.description ?? "").slice(0, 300), args: t.args, required: t.required, indicator: t.indicator })))).text;
  const redactText = (s: string) => (o.redact === false ? s : pseudonymize(s, o.salt, map).text);
  const rawContext = typeof o.context === "string" ? o.context : JSON.stringify(o.context ?? null);
  const context = redactText(rawContext);
  const evidence = [rawContext];
  // What an action may be aimed at: the data, or what the workflow's author wrote in the goal (a team mailbox, say).
  // Matched as a whole value in the decoded data: a piece of a longer one (patel@ in r.patel@) is a different target.
  const looked: Looked[] = [];
  const isKnown = (v: string) => v.length > 0 && [o.context, o.goal, ...looked.map((l) => l.answer)].some((root) => occurs(root, v));
  const seenInData = (v: string, format?: string) => v.length > 0 && evidence.some((e) => e.includes(v)) &&
    (!WHOLE_ONLY.has(format ?? "") || [o.context, ...looked.map((l) => l.answer)].some((root) => occurs(root, v)));
  const stop = (why: NonNullable<AgentResult["stop_reason"]>) => { res.status = "stopped"; res.stop_reason = why; };

  for (let n = 1; ; n++) {
    if (n > limits.max_steps) { stop("max_steps"); break; }
    const data = JSON.stringify({ event: context, observations: res.observations.map((x) => ({ id: x.id, tool: x.tool, args: x.args, result: x.result, error: x.error })), notes: notes.slice(-10) });
    const offered = o.tools.filter((t) => hasSomethingToAsk(t, t.kind === "read" ? evidence : [...evidence, o.goal]));
    const toolView = viewOf(offered);
    // Shown an empty list and nothing else, a small model made up tool names until it was stopped. This wording was
    // chosen by trial on a second local model: naming the reply's key there made it write the bare word, or hang.
    const noTool = offered.length ? "" : "TOOLS is empty on purpose: there is nothing here to look up or act on. Conclude from the event. ";
    const prompt = `${AGENT_PROTOCOL} turn\nGOAL: ${o.goal.slice(0, 2000)}\nSTEP: ${n} of ${limits.max_steps}\nCALLS MADE: ${calls}\nTOOLS: ${toolView}\n` +
      `${noTool}Reply with exactly one JSON object as the rules describe.\n${fence(data, 120_000)}`;
    const inEst = estimate(AGENT_SYSTEM) + estimate(prompt);
    if (res.usage.input_tokens + res.usage.output_tokens + inEst > limits.max_tokens) { stop("max_tokens"); break; }
    if (res.usage.cost_usd + (inEst * price.input_per_mtok) / 1e6 > limits.budget_usd) { stop("budget"); break; }
    let text: string;
    try {
      const c = await o.provider.complete({ system: AGENT_SYSTEM, prompt, triage: true });
      text = c.text;
      res.transcript.push({ n, prompt_sha256: sha256(prompt), reply_sha256: sha256(text), reply: text.slice(0, MAX_REPLY_CHARS) });
      if (!o.price) price = completionPrice(c);
      const u = c.usage ?? { input_tokens: inEst, output_tokens: estimate(c.text) };
      if (!c.usage) res.usage.estimated = true;
      res.usage.model_calls++; res.usage.input_tokens += u.input_tokens; res.usage.output_tokens += u.output_tokens;
      res.usage.cost_usd += (u.input_tokens * price.input_per_mtok + u.output_tokens * price.output_per_mtok) / 1e6;
    } catch (e) { notes.push(`provider error: ${(e as Error).message}`); stop("provider_error"); break; }
    if (res.usage.cost_usd > limits.budget_usd) { stop("budget"); break; }

    const reply = parseReply(text);
    if (!reply) {
      res.trace.push({ n, kind: "invalid", detail: "reply was not one JSON object with call or final" });
      notes.push(`step ${n}: your reply was not valid protocol JSON`);
      if (++badReplies >= 2) { stop("bad_output"); break; }
      continue;
    }
    if (reply.extra) notes.push(`step ${n}: only your first JSON object was read; send exactly one per reply`);
    if (reply.final) {
      const r = checkFinal(reply.final, new Set(res.observations.map((x) => x.id)));
      if ("error" in r) {
        res.trace.push({ n, kind: "invalid", detail: r.error });
        notes.push(`step ${n}: ${r.error}`);
        if (++badReplies >= 2) { stop("bad_output"); break; }
        continue;
      }
      res.final = r.final; res.status = "concluded";
      const details = [r.dropped.length ? `dropped unknown citations: ${r.dropped.join(", ").slice(0, 200)}` : "", reply.extra ? "only the first object of the reply was read" : ""].filter(Boolean);
      res.trace.push({ n, kind: "final", detail: details.join("; ") || undefined });
      break;
    }
    const call = reply.call!;
    calls++;
    const t = declared.get(call.tool);
    if (!t) {
      refusals++;
      res.trace.push({ n, kind: "refused", tool: call.tool.slice(0, 64), detail: "undeclared tool" });
      notes.push(`step ${n}: "${call.tool.slice(0, 64)}" is not a declared tool; only these exist: ${[...declared.keys()].join(", ")}`);
      if (refusals >= MAX_REFUSALS) { stop("refusals"); break; }
      continue;
    }
    const chk = checkArgs(t, call.args, map, t.kind === "read" ? seenInData : undefined, t.kind === "act" ? isKnown : undefined);
    if (!chk.ok) {
      refusals++;
      res.trace.push({ n, kind: "refused", tool: t.name, detail: chk.error });
      notes.push(`step ${n}: ${t.name} refused: ${chk.error}`);
      if (refusals >= MAX_REFUSALS) { stop("refusals"); break; }
      continue;
    }
    const key = `${t.name} ${JSON.stringify(chk.real, Object.keys(chk.real).sort())}`;
    if (done.has(key)) { refusals++; res.trace.push({ n, kind: "refused", tool: t.name, detail: "duplicate call" }); notes.push(`step ${n}: duplicate call to ${t.name}: it is already ${t.kind === "act" ? "proposed to a human" : `answered under "observations"`}. Do not ask again; reply with "final" now.`); if (refusals >= MAX_REFUSALS) { stop("refusals"); break; } continue; }
    done.add(key);
    if (t.kind === "act") {
      // Real values go to the approval (a human sees exactly what would be sent); the model only ever saw placeholders.
      res.proposed_actions.push({ tool: t.name, args: chk.real });
      (res.proposal_sources ??= []).push(valueSources(chk.real, o.context, looked));
      res.trace.push({ n, kind: "proposed", tool: t.name });
      notes.push(`step ${n}: ${t.name} proposed for human approval (not executed)`);
      continue;
    }
    const obs: Observation = { id: `obs-${res.observations.length + 1}`, tool: t.name, args: call.args };
    try {
      const out = await o.exec(t.name, chk.real);
      const s = (typeof out === "string" ? out : JSON.stringify(out ?? null)).slice(0, MAX_RESULT_CHARS);
      evidence.push(s);
      looked.push({ id: obs.id, answer: out, asked: Object.values(chk.real).map(String) });
      obs.result = redactText(s);
    } catch (e) { obs.error = redactText(String((e as Error).message ?? e).slice(0, 300)); } // errors can echo remote bodies
    res.observations.push(obs);
    res.trace.push({ n, kind: "observed", tool: t.name, obs: obs.id, detail: obs.error });
  }

  if (res.status === "stopped") res.escalate_reasons.push(`stopped: ${res.stop_reason}`);
  if (res.final && res.final.confidence < limits.min_confidence) res.escalate_reasons.push(`confidence ${res.final.confidence} below ${limits.min_confidence}`);
  if (res.final && res.final.citations.length === 0) res.escalate_reasons.push("conclusion cites no evidence");
  // "I cannot tell", however sure of it, decides nothing: left unescalated, the alert reaches nobody.
  if (res.final?.verdict === "unknown") res.escalate_reasons.push("the agent could not decide: a person needs to");
  if (res.final) {
    res.floor = floorCheck(res.final, rawContext, res.observations);
    for (const d of res.floor.disagreements) res.escalate_reasons.push(`floor: ${d}`);
  }
  if (refusals > 0) res.escalate_reasons.push(`${refusals} refused tool call(s): possible injection`);
  res.escalate = res.escalate_reasons.length > 0;
  return res;
}
