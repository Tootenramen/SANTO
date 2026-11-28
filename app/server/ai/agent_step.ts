// The contract between the engine (core lane) and the bounded agent. A workflow declares:
//   { "id": "investigate", "type": "agent", "goal": "...", "input": "{{ event.body }}",
//     "tools": [{ "action": "intel.lookup_ip", "kind": "read" }, { "action": "edr.isolate_host" }],
//     "max_steps": 6, "max_tokens": 30000, "budget_usd": 0.2, "min_confidence": 0.6 }
// Tools are pack actions (CORE-1). Deny by default: a tool is "act" unless the step says "read", and a pack action
// that requires approval can never be "read", and neither can one that WRITES: a read tool must be a literal GET/HEAD,
// or carry `read_only: true` from its pack (POST-shaped searches). Event data is attacker-controlled, so an ungated
// write picked "verbatim from the event" would still let an injected event act. Only flat inputs are agent-callable.
import type { PackRegistry } from "../packs/packs.ts";
import type { Schema } from "../packs/schema.ts";
import type { ToolSpec, ArgSpec, AgentLimits } from "./agent.ts";
import { FORMATS, validateTools } from "./agent.ts";
import { BUILTIN_TOOLS } from "./correlate.ts";

/** A pack action, or a built-in local tool (`{ "builtin": "santo.related_events" }`, read-only by construction). */
export type AgentToolRef = { action?: string; kind?: "read" | "act"; builtin?: string };
const INDICATOR: Record<string, string> = { ipv4: "ipv4", email: "email", uri: "url", sha256: "hash", sha1: "hash", md5: "hash" };

/** GET/HEAD written literally (a templated method could resolve to anything), or the pack's explicit read_only flag. */
export function isReadOnly(a: { http?: { method?: unknown }; read_only?: unknown }): boolean {
  if ((a as { read_only?: unknown }).read_only === true) return true;
  const m = a.http?.method === undefined ? "GET" : a.http.method;
  return typeof m === "string" && (m.toUpperCase() === "GET" || m.toUpperCase() === "HEAD");
}

export function toolsFromPacks(refs: unknown, packs: Pick<PackRegistry, "action">): { tools: ToolSpec[]; errors: string[] } {
  if (!Array.isArray(refs) || refs.length === 0) return { tools: [], errors: ["tools must be a non-empty array of { action, kind? }"] };
  const tools: ToolSpec[] = [], errors: string[] = [];
  refs.slice(0, 20).forEach((r: AgentToolRef, i) => {
    const at = `tools[${i}]`;
    if (r && typeof r.builtin === "string") {
      const b = Object.hasOwn(BUILTIN_TOOLS, r.builtin) ? BUILTIN_TOOLS[r.builtin] : undefined;
      if (!b) errors.push(`${at}: no built-in tool "${r.builtin.slice(0, 64)}" (known: ${Object.keys(BUILTIN_TOOLS).join(", ")})`);
      else if (r.kind !== undefined || r.action !== undefined) errors.push(`${at}: a built-in tool takes no action or kind`);
      else tools.push(b);
      return;
    }
    if (!r || typeof r.action !== "string") { errors.push(`${at}.action required ("pack.action") or builtin`); return; }
    if (r.kind !== undefined && r.kind !== "read" && r.kind !== "act") { errors.push(`${at}.kind must be read or act`); return; }
    const found = packs.action(r.action);
    if (!found) { errors.push(`${at}: no loaded pack provides "${r.action}"`); return; }
    if (r.kind === "read" && found.action.requires_approval) { errors.push(`${at}: "${r.action}" requires approval, so it cannot be a read tool`); return; }
    if (r.kind === "read" && !isReadOnly(found.action)) { errors.push(`${at}: "${r.action}" writes, so it cannot be a read tool`); return; }
    const s: Schema = found.action.input_schema ?? {};
    if (s.type !== "object" || !s.properties) { errors.push(`${at}: "${r.action}" input is not a flat object, not agent-callable`); return; }
    const args: Record<string, ArgSpec> = {};
    let indicator: string | undefined;
    for (const [k, p] of Object.entries(s.properties)) {
      const type = p.type === "integer" ? "number" : p.type;
      if (type !== "string" && type !== "number" && type !== "boolean") { errors.push(`${at}: argument "${k}" of "${r.action}" is ${p.type}, not agent-callable`); return; }
      const a: ArgSpec = { type };
      if (p.enum) a.enum = p.enum.filter((x): x is string | number => typeof x === "string" || typeof x === "number");
      if (p.maxLength !== undefined) a.max_length = p.maxLength;
      if (p.format && Object.hasOwn(FORMATS, p.format)) { a.format = p.format; indicator ??= INDICATOR[p.format]; }
      args[k] = a;
    }
    tools.push({ name: r.action, kind: r.kind ?? "act", description: String(found.action.description ?? found.action.title ?? r.action).slice(0, 300), args, required: s.required, indicator });
  });
  if (refs.length > 20) errors.push("at most 20 tools");
  return { tools, errors: errors.length ? errors : validateTools(tools) };
}

/** Problems with an agent step, for validateWorkflow. With a registry, the tools are resolved against loaded packs. */
export const AUTONOMY = ["suggest", "ask", "auto"] as const;
export type Autonomy = (typeof AUTONOMY)[number];
/** Step types that change something outside the run; a suggest-only agent may not be followed by any of them. */
export const ACTING_STEPS = new Set(["http", "action", "run_workflow", "table_upsert", "table_delete"]);

export function validateAgentStep(s: Record<string, unknown>, packs?: Pick<PackRegistry, "action">): string[] {
  const errs: string[] = [];
  if (typeof s.goal !== "string" || !s.goal.trim()) errs.push("goal required");
  for (const k of ["max_steps", "max_tokens", "budget_usd", "min_confidence"]) {
    if (s[k] !== undefined && (typeof s[k] !== "number" || !Number.isFinite(s[k]) || (s[k] as number) < 0)) errs.push(`${k} must be a non-negative number`);
  }
  if (!Array.isArray(s.tools) || s.tools.length === 0) errs.push("tools must be a non-empty array of { action, kind? }");
  else if (packs) errs.push(...toolsFromPacks(s.tools, packs).errors);
  // Autonomy dial (FR33 F18). suggest: the agent can look things up and recommend, never propose an action. ask: act tools are
  // proposed and a human approves each one (the default and the only way an action ever runs). auto: not available yet, because
  // an automatic action needs a verified undo and no pack declares one; it is refused rather than silently treated as ask.
  if (s.autonomy !== undefined && !AUTONOMY.includes(s.autonomy as never)) errs.push(`autonomy must be one of ${AUTONOMY.join(", ")}`);
  else if (s.autonomy === "auto") errs.push("autonomy auto is not available: automatic actions need a verified undo, and no pack declares one yet. Use ask");
  else if (s.autonomy === "suggest" && Array.isArray(s.tools)) {
    if ((s.tools as AgentToolRef[]).some((t) => t?.kind === "act")) errs.push("autonomy suggest allows read tools only");
    else if (packs) for (const t of toolsFromPacks(s.tools, packs).tools) if (t.kind === "act") errs.push(`autonomy suggest: "${t.name}" is an act tool; mark it kind "read" only if it is read-only, or use ask`);
  }
  return errs;
}

export function limitsOf(s: Record<string, unknown>): Partial<AgentLimits> {
  const pick = (k: string) => (typeof s[k] === "number" ? (s[k] as number) : undefined);
  return { max_steps: pick("max_steps"), max_tokens: pick("max_tokens"), budget_usd: pick("budget_usd"), min_confidence: pick("min_confidence") };
}
