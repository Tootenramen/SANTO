// PAR-4 investigation report: the analyst's work shown as an analyst would hand it over. Built deterministically from
// the agent result (no model call), so it can be rendered in the run view, pasted into a case, or audited offline.
// Every line of reasoning carries the ids it rests on; evidence ids resolve to the exact tool call and result; every
// proposed action is labelled as waiting for a human. The report is a view of untrusted model output: it adds no
// authority and its text must be rendered as text, never HTML.
import { oneLine } from "./harden.ts";
import type { AgentResult, Observation } from "./agent.ts";
import { nextChecks } from "./guidance.ts";

export type Decision = "escalated" | "act-with-approval" | "close-candidate" | "monitor";
export type Report = {
  headline: string;
  verdict: string; severity: string; confidence: number | null; confidence_band: "high" | "medium" | "low" | "none";
  decision: Decision; decision_reason: string;
  findings: { claim: string; citations: string[] }[];
  evidence: { id: string; tool: string; args: Record<string, unknown>; result: string; error?: string }[];
  timeline: { n: number; what: string; cites?: string }[];
  proposed_actions: { tool: string; args: Record<string, unknown>; status: "awaiting human approval" }[];
  escalate_reasons: string[];
  /** The deterministic rules' reading when it disagrees with the model (floor.ts); null when they agree or no conclusion. */
  second_reading: { verdict: string; severity: string; rules: string[]; disagreements: string[] } | null;
  /** What to verify next, per tactic of the rules the findings name (static reviewed text; see guidance.ts). */
  next_checks: ReturnType<typeof nextChecks>;
  usage: AgentResult["usage"];
  markdown: string;
};

const band = (c: number | undefined): Report["confidence_band"] => (c === undefined ? "none" : c >= 0.8 ? "high" : c >= 0.6 ? "medium" : "low");
const clip = (s: unknown, n: number) => { const t = typeof s === "string" ? s : JSON.stringify(s ?? null); return t.length > n ? `${t.slice(0, n)}...` : t; };
/** Markdown-inert: reports are pasted into cases and chat, where untrusted text must not become links, images or HTML. */
const inert = (s: string) => oneLine(s).replace(/[\\`*_[\]<>|#!]/g, (c) => `\\${c}`);

/** What there is to say when a step kept no result: it failed, was cut off, or its record was past the size limit. */
function noRecord(tooLarge: boolean): Report {
  const headline = tooLarge ? "NO REPORT: the record of this step was too large to keep" : "NO REPORT: this step kept no result";
  const decision_reason = tooLarge ? "a human must decide: what the investigation concluded is not in the record" : "a human must decide: the step left no investigation to report";
  return {
    headline, verdict: "none", severity: "none", confidence: null, confidence_band: "none", decision: "escalated", decision_reason,
    findings: [], evidence: [], timeline: [], proposed_actions: [], escalate_reasons: [], second_reading: null, next_checks: [],
    usage: { model_calls: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0, estimated: false },
    markdown: [`### Investigation: ${headline}`, "", `Decision: ${decision_reason}.`].join("\n"),
  };
}

export function investigationReport(r: AgentResult & { record_cut?: string }): Report {
  if (!Array.isArray(r?.trace)) return noRecord((r as { truncated?: unknown } | null)?.truncated === true);
  const f = r.final;
  const decision: Decision = r.escalate ? "escalated"
    : r.proposed_actions.length ? "act-with-approval"
    : f && f.verdict === "benign" && f.confidence >= 0.8 ? "close-candidate"
    : "monitor";
  const decision_reason = {
    "escalated": `a human must decide: ${r.escalate_reasons.join("; ")}`,
    "act-with-approval": `${r.proposed_actions.length} action(s) proposed; none run until a human approves`,
    "close-candidate": "benign with high confidence; an analyst may close it (nothing is closed automatically)",
    "monitor": "no action proposed; watch for recurrence",
  }[decision];
  const byId = new Map<string, Observation>(r.observations.map((o) => [o.id, o]));
  const timeline = r.trace.map((t) => ({
    n: t.n,
    what: t.kind === "observed" ? `looked up ${t.tool}${t.detail ? ` (failed: ${t.detail})` : ""}`
      : t.kind === "proposed" ? `proposed ${t.tool} for approval`
      : t.kind === "refused" ? `refused ${t.tool ?? "a call"}: ${t.detail ?? ""}`
      : t.kind === "invalid" ? `invalid reply: ${t.detail ?? ""}`
      : `concluded${t.detail ? ` (${t.detail})` : ""}`,
    ...(t.obs ? { cites: t.obs } : {}),
  }));
  if (r.status === "stopped") timeline.push({ n: (r.trace.at(-1)?.n ?? 0) + 1, what: `stopped: ${r.stop_reason}` });
  const findings = f?.findings.length ? f.findings : f ? [{ claim: f.summary, citations: f.citations }] : [];
  const evidence = [...new Set(findings.flatMap((x) => x.citations).concat(f?.citations ?? []))].filter((id) => byId.has(id)).map((id) => {
    const o = byId.get(id)!;
    return { id, tool: o.tool, args: o.args, result: clip(o.result, 400), ...(o.error ? { error: o.error } : {}) };
  });
  const headline = f
    ? `${f.verdict.toUpperCase()} / ${f.severity} / confidence ${f.confidence.toFixed(2)} (${band(f.confidence)}): ${decision.replace(/-/g, " ")}`
    : `NO CONCLUSION (${r.stop_reason}): escalated`;
  const rep: Omit<Report, "markdown"> = {
    headline, verdict: f?.verdict ?? "none", severity: f?.severity ?? "none", confidence: f?.confidence ?? null, confidence_band: band(f?.confidence),
    decision, decision_reason, findings, evidence, timeline,
    proposed_actions: r.proposed_actions.map((a) => ({ tool: a.tool, args: a.args, status: "awaiting human approval" as const })),
    escalate_reasons: r.escalate_reasons,
    second_reading: r.floor?.disagreements.length ? { verdict: r.floor.verdict, severity: r.floor.severity, rules: r.floor.rules, disagreements: r.floor.disagreements } : null,
    next_checks: nextChecks([...findings.map((x) => x.claim), f?.summary ?? ""]), usage: r.usage,
  };
  const md = [
    `### Investigation: ${inert(headline)}`, "",
    `Decision: ${inert(decision_reason)}.`, "",
    ...(r.record_cut ? [`Record: ${inert(r.record_cut)}.`, ""] : []),
    "Findings:", ...(findings.length ? findings.map((x) => `- ${inert(x.claim)} (${x.citations.join(", ")})`) : ["- none"]), "",
    "Evidence:", ...(evidence.length ? evidence.map((e) => `- ${e.id}: ${inert(e.tool)} ${inert(clip(e.args, 120))} -> ${inert(e.error ? `error ${e.error}` : e.result)}`) : ["- the event only"]), "",
    ...(rep.second_reading ? [`Second reading (deterministic rules, no model): ${rep.second_reading.verdict.toUpperCase()} / ${rep.second_reading.severity}${rep.second_reading.rules.length ? ` [${rep.second_reading.rules.join(", ")}]` : ""}`, ...rep.second_reading.disagreements.map((d) => `- ${inert(d)}`), ""] : []),
    "Timeline:", ...timeline.map((t) => `${t.n}. ${inert(t.what)}${t.cites ? ` (${t.cites})` : ""}`), "",
    ...(rep.next_checks.length ? ["Check next:", ...rep.next_checks.flatMap((n) => [`- ${n.tactic}: ${n.guide.meaning}`, ...n.guide.check.map((c) => `  - ${c}`), ...(n.guide.false_positives.length ? [`  - often benign: ${n.guide.false_positives.join("; ")}`] : [])]), ""] : []),
    ...(rep.proposed_actions.length ? ["Proposed actions (awaiting human approval):", ...rep.proposed_actions.map((a) => `- ${inert(a.tool)} ${inert(clip(a.args, 160))}`), ""] : []),
    `Model calls ${r.usage.model_calls}, tokens ${r.usage.input_tokens + r.usage.output_tokens}${r.usage.estimated ? " (estimated)" : ""}, cost $${r.usage.cost_usd.toFixed(4)}. AI output: verify before acting.`,
  ].join("\n");
  return { ...rep, markdown: md };
}
