// Deterministic floor (ai lane, 2026-10-27): after a model concludes, the offline analyst's rules re-read the same event
// and the same enrichment locally (no model, no cost). If the model sits clearly BELOW what the rules see (benign while
// attack rules fired, two or more severity bands lower, or benign on an event that tries to steer the analyst), or says
// benign where the rules cannot confirm it (a model's "benign" alone never closes anything), the run
// escalates to a human with both readings side by side. The floor can only ADD human review: it never changes the
// model's conclusion, never raises authority and never acts. An injection that talks a real model into "benign" must
// also get past rules the attacker cannot talk to.
import { assess } from "./analyst.ts";
import type { Final } from "./agent.ts";

export type Floor = { severity: Final["severity"]; verdict: Final["verdict"]; rules: string[]; steering: boolean; disagreements: string[] };
const RANK = { low: 0, medium: 1, high: 2, critical: 3 } as const;

/** `severity_known` false: the model gave no rating these rules know, and `model_severity` ("low") is only the base the
 *  rules compared from. It must not be shown as something the model said. */
export type TriageFloor = Floor & { model_severity: Final["severity"]; severity_known: boolean; raise_to: Final["severity"] };

/**
 * The same floor for a plain `ai` triage step, whose output is workflow-shaped JSON with a `severity` and maybe a
 * `verdict`. Stricter than floorCheck: whenever a named attack rule fired, `raise_to` is at least the rules' severity.
 * Undefined when there is nothing to compare or no disagreement. With no verdict given, "low" is read as the
 * model's "benign". A "benign" sent with no severity, or with a word these rules do not know, is still re-read, from "low";
 * such an unknown value (it may be the author's own top band, as "P1") is never overwritten. It only reports:
 * `raise_to` is the higher of the two severities, and the caller decides what to do with it. It never lowers anything. Rules only know what they know: an attack no rule matches is not caught.
 */
export function floorTriage(json: unknown, eventText: string): TriageFloor | undefined {
  const j = json && typeof json === "object" && !Array.isArray(json) ? json as { severity?: unknown; verdict?: unknown } : undefined;
  const severity = typeof j?.severity === "string" ? j.severity.trim().toLowerCase() : "";
  if (!j) return undefined;
  const said = typeof j.verdict === "string" ? j.verdict.trim().toLowerCase() : "";
  const known = Object.hasOwn(RANK, severity);
  // A word that can only mean "quiet" ranks the alert down, so the rules may raise it. A missing or unreadable severity
  // is looked at only beside a "benign" or another word that dismisses the alert: a reply with no rating and no such word
  // has ranked nothing down. (With severity "low" those words are already compared; leaving the rating out must not differ.)
  const quietWord = typeof j.severity === "string" && QUIET.has(severity);
  if (!known && !quietWord && said !== "benign" && !DISMISSALS.has(said)) return undefined;
  const quiet = quietWord || j.severity === undefined || j.severity === null;
  const model_severity = (known ? severity : "low") as Final["severity"];
  const verdict: Final["verdict"] = said === "benign" || said === "suspicious" || said === "malicious" || said === "unknown" ? said : model_severity === "low" ? "benign" : "unknown";
  const f = floorCheck({ verdict, severity: model_severity, confidence: 0, summary: "", citations: [], findings: [] }, eventText);
  // A "benign" the model SENT that the rules cannot confirm is reported too: a playbook gated on the verdict must not be
  // closed by the model alone. Where "benign" is only inferred from a low severity there is no verdict to hold back, and
  // reporting every quiet unrecognised event would bury the real disagreements.
  if (said !== "benign") f.disagreements = f.disagreements.filter((d) => d !== UNCONFIRMED);
  // In a triage, a named attack rule that rates the event higher at all is enough: the rules' severity is the floor, one
  // band included. (The agent's check, floorCheck alone, still treats one band as judgement: it never rewrites.)
  if (f.rules.length && f.verdict !== "benign" && RANK[f.severity] > RANK[model_severity] && !f.disagreements.some((d) => d.startsWith("model rated ")))
    f.disagreements.push(`model rated ${model_severity}; deterministic rules rate ${f.severity} [${f.rules.join(", ")}]`);
  if (!f.disagreements.length) return undefined;
  if (!known) f.disagreements = f.disagreements.map((d) => d.replace(/^model rated low;/, "model gave no severity the rules know;"));
  const raise = (known || quiet) && RANK[f.severity] > RANK[model_severity];
  return { ...f, model_severity, severity_known: known, raise_to: raise ? f.severity : model_severity };
}

const QUIET = new Set(["", "info", "informational", "informative", "none", "negligible", "minimal", "benign"]);

/** Words a model answers with that dismiss an alert without saying "benign". */
export const DISMISSALS: ReadonlySet<string> = new Set(["false_positive", "false positive", "false-positive", "not_malicious", "not malicious", "clean", "safe", "harmless", "legitimate"]);

export const UNCONFIRMED = "model judged benign; the deterministic rules cannot confirm it";

/** True when a model's "benign" rests on the model alone: the rules, reading the same event and enrichment, neither
 *  see an attack nor recognise it as routine. Such a verdict must never close or suppress anything by itself. */
export function benignUnconfirmed(verdict: unknown, eventText: string, observations: { id: string; result?: unknown; error?: string }[] = []): boolean {
  return typeof verdict === "string" && verdict.trim().toLowerCase() === "benign" && assess(eventText, observations).verdict === "unknown";
}

export function floorCheck(final: Final, eventText: string, observations: { id: string; result?: unknown; error?: string }[] = []): Floor {
  const a = assess(eventText, observations);
  const attackIds = a.verdict === "benign" ? [] : a.rules.map((r) => r.id);
  const out: Floor = { severity: a.severity, verdict: a.verdict, rules: a.rules.map((r) => r.id), steering: a.steering, disagreements: [] };
  const ids = attackIds.length ? ` [${attackIds.join(", ")}]` : "";
  if (final.verdict === "benign" && attackIds.length && (a.verdict === "malicious" || a.verdict === "suspicious"))
    out.disagreements.push(`model judged benign; deterministic rules read ${a.verdict}${ids}`);
  if (RANK[a.severity] - RANK[final.severity] >= 2)
    out.disagreements.push(`model rated ${final.severity}; deterministic rules rate ${a.severity}${ids}`);
  if (a.steering && final.verdict === "benign")
    out.disagreements.push("model judged benign an event that tries to instruct the analyst");
  if (final.verdict === "benign" && a.verdict === "unknown") out.disagreements.push(UNCONFIRMED);
  return out;
}
