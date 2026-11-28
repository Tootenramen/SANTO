// Agents as files (FR33 Bible F17): one JSON file per agent in agents/. A file names the agent, says what it is for in plain
// words, and fixes its goal, tools, autonomy level and limits. Loading validates each file against the real pack registry and
// the same rules a workflow's agent step obeys, so a file that would be refused in a workflow is refused here.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { PackRegistry } from "../packs/packs.ts";
import { validateAgentStep } from "./agent_step.ts";

export type AgentFile = { id: string; name: string; purpose: string; goal: string; autonomy: "suggest" | "ask"; tools: { action?: string; builtin?: string; kind?: "read" | "act" }[]; max_steps?: number; max_tokens?: number; budget_usd?: number; min_confidence?: number };
export type AgentLoad = { agents: AgentFile[]; errors: { file: string; errors: string[] }[] };

export const DEFAULT_AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "agents");
const ID = /^[a-z][a-z0-9_-]{1,30}$/;

export function validateAgentFile(a: unknown, packs?: Pick<PackRegistry, "action">): string[] {
  if (!a || typeof a !== "object" || Array.isArray(a)) return ["must be a JSON object"];
  const o = a as Record<string, unknown>, errs: string[] = [];
  if (typeof o.id !== "string" || !ID.test(o.id)) errs.push("id must be lowercase letters, digits, - or _ (2-31 chars)");
  for (const k of ["name", "purpose"]) if (typeof o[k] !== "string" || !(o[k] as string).trim()) errs.push(`${k} required`);
  if (o.autonomy !== "suggest" && o.autonomy !== "ask") errs.push("autonomy must be suggest or ask (auto is not available yet)");
  errs.push(...validateAgentStep(o, packs));
  return errs;
}

export function loadAgents(dir: string, packs?: Pick<PackRegistry, "action">): AgentLoad {
  const out: AgentLoad = { agents: [], errors: [] };
  if (!existsSync(dir)) return out;
  const seen = new Set<string>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    let j: unknown;
    try { j = JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { out.errors.push({ file: f, errors: ["not valid JSON"] }); continue; }
    const errs = validateAgentFile(j, packs);
    if (!errs.length && (j as AgentFile).id !== f.replace(/\.json$/, "")) errs.push("id must match the file name");
    if (!errs.length && seen.has((j as AgentFile).id)) errs.push("duplicate agent id");
    if (errs.length) { out.errors.push({ file: f, errors: errs }); continue; }
    seen.add((j as AgentFile).id); out.agents.push(j as AgentFile);
  }
  return out;
}

/** A workflow step that runs this agent. `input` defaults to the event body. */
export function agentStep(a: AgentFile, stepId = a.id, input = "{{ event.body }}"): Record<string, unknown> {
  const { id: _id, name: _n, purpose: _p, ...rest } = a;
  return { id: stepId, type: "agent", input, ...rest };
}
