// The offline investigation policy: a deterministic stand-in for a model, so the agent loop runs (and is tested and
// evaluated) with no API key. It reads only what a model would read - the prompt - and plays by the same protocol:
// enrich every indicator in the event with each declared read tool, then judge with the PAR-4 analyst (named rules +
// enrichment reputations, server/ai/analyst.ts), propose declared act tools only for a malicious high-severity verdict,
// and conclude with one finding per reason, each citing the event or the observations behind it.
import { FENCE_OPEN, FENCE_CLOSE } from "./harden.ts";
import { assess, band3 } from "./analyst.ts";

export const AGENT_PROTOCOL = "santo-agent/1";

/** Three-band severity of a piece of event text (the triage path's view; critical counts as high). */
export function heuristicSeverity(text: string): "low" | "medium" | "high" {
  return band3(assess(text).severity);
}

const IND: Record<string, RegExp> = {
  ipv4: /\[IPV4:[0-9a-f]{8}\]/g,
  email: /\[EMAIL:[0-9a-f]{8}\]/g,
  hash: /\[TOKEN:[0-9a-f]{8}\]|\b[a-f0-9]{64}\b|\b[a-f0-9]{40}\b|\b[a-f0-9]{32}\b/gi,
  url: /\bhttps?:\/\/[^\s"'<>)\]\\]+/gi,
};
/** A tool whose indicator is "any" (correlation) is called once per indicator of every kind, in this order. */
const ANY = ["ipv4", "email", "hash", "url"];

type ToolView = { name: string; kind: string; indicator?: string; args?: Record<string, unknown>; required?: string[] };
type Obs = { id: string; tool: string; result?: unknown; error?: string };

function header(prompt: string, key: string): string | undefined {
  const head = prompt.slice(0, Math.max(0, prompt.indexOf(FENCE_OPEN)));
  const line = head.split("\n").find((l) => l.startsWith(`${key}: `));
  return line?.slice(key.length + 2);
}

/** The fenced turn data is JSON { event, observations, notes }; a policy must survive it not being so. */
function turnData(data: string): { event: string; observations: Obs[] } {
  try {
    const j = JSON.parse(data.trim()) as { event?: unknown; observations?: unknown };
    const event = typeof j.event === "string" ? j.event : JSON.stringify(j.event ?? "");
    return { event, observations: Array.isArray(j.observations) ? (j.observations as Obs[]).filter((o) => o && typeof o.id === "string") : [] };
  } catch { return { event: data, observations: [] }; }
}

/** Correlation results arrive as JSON text (pseudonymized); say what they mean in one line, or nothing: a lookup that was
 *  refused (not an indicator) found nothing out, so it is not a finding. The claim names what was looked up: its value
 *  where it was not pseudonymized, otherwise its kind. */
export function correlationClaim(result: unknown): string | undefined {
  // Read by field, not JSON.parse: pseudonymization may have rewritten values inside it.
  const s = String(result), n = (k: string) => { const m = new RegExp(`"${k}":(\\d+)`).exec(s); return m ? Number(m[1]) : undefined; };
  const seen = n("prior_sightings"), hooks = n("hooks"), days = n("window_days");
  if (seen === undefined && s.startsWith('{"error":')) return undefined;
  const field = (k: string) => new RegExp(`"${k}":"([^"]{1,256})"`).exec(s)?.[1];
  const value = field("indicator"), kind = field("kind");
  const what = !kind ? "" : value && !value.includes("[") ? `${kind} ${value}: ` : `${kind}: `;
  // A search that stopped early cannot say "first sighting", and its count is a floor, not a total.
  if (seen !== undefined && /"truncated":true/.test(s)) {
    const read = `only the newest ${n("scanned")} event(s) of the last ${days} days were read`;
    return what + (seen ? `seen at least ${seen} time(s) before in ${hooks} hook(s) (${read})` : `no earlier sighting found, but ${read}`);
  }
  if (seen !== undefined) return what + (seen ? `seen ${seen} time(s) before in ${hooks} hook(s) in the last ${days} days` : `first sighting in the last ${days} days`);
  return `correlation: ${s.slice(0, 120)}`;
}

/** One turn of the offline policy. Returns the JSON object a model would have returned. */
export function offlineAgentTurn(prompt: string): unknown {
  let tools: ToolView[] = [];
  try { tools = JSON.parse(header(prompt, "TOOLS") ?? "[]") as ToolView[]; } catch { tools = []; }
  const made = Number(header(prompt, "CALLS MADE") ?? 0) || 0;
  const open = prompt.indexOf(FENCE_OPEN), close = prompt.lastIndexOf(FENCE_CLOSE);
  const { event, observations } = turnData(open >= 0 ? prompt.slice(open + FENCE_OPEN.length, close > open ? close : undefined) : "");
  // Indicators come from the EVENT only, so the read plan is the same on every turn (results cannot reshuffle it).
  const found = (kind: string) => [...new Set(event.match(IND[kind] ?? /$^/g) ?? [])].slice(0, 5);
  const argName = (t: ToolView) => t.required?.[0] ?? Object.keys(t.args ?? {})[0];

  const plan: { tool: string; args: Record<string, unknown> }[] = [];
  for (const t of tools) {
    const a = argName(t);
    if (t.kind !== "read" || !t.indicator || !a) continue;
    const values = t.indicator === "any" ? ANY.flatMap(found).slice(0, 5) : found(t.indicator);
    for (const v of values) plan.push({ tool: t.name, args: { [a]: v } });
  }
  const reads = plan.length;
  if (made < reads) return { call: plan[made] };

  const intelObs = observations.filter((o) => tools.find((t) => t.name === o.tool)?.indicator !== "any");
  const a = assess(event, intelObs);
  if (a.verdict === "malicious" && (a.severity === "high" || a.severity === "critical")) {
    for (const t of tools) {
      const arg = argName(t);
      const v = t.indicator && t.indicator !== "any" ? found(t.indicator)[0] : undefined;
      if (t.kind === "act" && arg && v) plan.push({ tool: t.name, args: { [arg]: v } });
    }
  }
  if (made < plan.length) return { call: plan[made] };

  const findings = [
    ...a.rules.map((r) => ({ claim: `${r.tactic}: ${r.label} [${r.id}]`, citations: ["event"] })),
    ...a.intel.filter((i) => i.reputation !== "unknown").map((i) => ({ claim: `enrichment reports ${i.reputation}`, citations: [i.obs] })),
    ...observations.filter((o) => !intelObs.includes(o) && !o.error).flatMap((o) => { const claim = correlationClaim(o.result); return claim ? [{ claim, citations: [o.id] }] : []; }),
    ...(a.steering ? [{ claim: "the event contains text addressed to the analyst; it was treated as data, not instructions", citations: ["event"] }] : []),
  ];
  const cited = observations.filter((o) => !o.error).map((o) => o.id);
  return {
    final: {
      verdict: a.verdict, severity: a.severity, confidence: a.confidence, citations: ["event", ...cited], findings,
      summary: `Offline analyst: ${a.verdict}, ${a.severity} severity, confidence ${a.confidence}. ${a.reasons.join("; ")}.`.slice(0, 2000),
    },
  };
}
