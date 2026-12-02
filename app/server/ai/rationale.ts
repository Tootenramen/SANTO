// Approval rationale (ai lane, 2026-10-27): a human approving an agent's proposed action should see WHY, in one screen,
// not a bare tool name and arguments. Built deterministically from the agent result (no model): the exact action, the
// conclusion and confidence, the findings that cite evidence, the evidence itself (which lookup returned what), the
// deterministic floor's reading, and what rejecting means. Untrusted text is escaped and clipped; the rationale adds no
// authority (the approval itself is the engine's, and the engine sends exactly the args shown here).
import type { AgentResult, ToolCall } from "./agent.ts";
import { oneLine } from "./harden.ts";
import { THE_TEXT } from "./sources.ts";
import type { ValueSource } from "./sources.ts";

export type Rationale = { action: string; conclusion: string; supporting: string[]; evidence: string[]; caution: string[]; if_rejected: string; text: string };

const inert = (s: unknown, n = 200) => { const t = oneLine(typeof s === "string" ? s : JSON.stringify(s ?? null)); return (t.length > n ? `${t.slice(0, n)}...` : t).replace(/[\\`*_[\]<>|#!]/g, (c) => `\\${c}`); };

/** One value's origin in words, with the doubt a person should weigh when it is not a field of the event or a lookup's answer. */
function describe(s: ValueSource): { line: string; doubt?: string } {
  const arg = inert(s.arg, 40), names = (l: string[]) => l.map((x) => inert(x, 120)).join(", ");
  const found = [
    s.whole[0] === THE_TEXT ? "the whole of what the agent was given" : s.whole.length ? `the value of event field ${names(s.whole)}` : "",
    s.lookups.length ? `in the answer of lookup ${names(s.lookups)}` : "",
    s.inside[0] === THE_TEXT ? "mentioned inside the text the agent was given" : s.inside.length ? `mentioned inside the text of ${names(s.inside)}` : "",
    s.quoted_by?.length ? `mentioned inside text that lookup ${names(s.quoted_by)} returned` : "",
  ].filter(Boolean);
  if (!found.length) return { line: `${arg}: not found in the event or in a lookup's answer`, doubt: `${arg} is in neither the event nor a lookup's answer: find out where it came from` };
  const line = `${arg}: ${found.join("; ")}`;
  // A lookup can vouch only for a value the event never mentioned: a log search answers with the planted sentence's record.
  if (s.whole.length || (s.lookups.length && !s.inside.length)) return { line };
  return { line, doubt: `${arg} is no field of the event: it is only mentioned inside text, and whoever can write that text can choose this target` };
}

// One word that mixes Latin letters with Cyrillic or Greek ones, or any full-width Latin letter or digit. A word wholly in
// one alphabet is ordinary text, and so is the micro sign of a unit written before an "s".
const WORD = /[\p{L}\p{N}]+/gu;
const FULL_WIDTH = /[０-９Ａ-Ｚａ-ｚ]/;
const looksAlike = (w: string) => FULL_WIDTH.test(w) || (/\p{Script=Latin}/u.test(w) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(w) && !/^\d*μs$/.test(w));

/** Arguments of a proposed action that could be read as other text than they are. */
function lookAlikes(args: unknown): string[] {
  if (!args || typeof args !== "object") return [];
  return Object.entries(args).flatMap(([k, v]) => (typeof v === "string" && (v.match(WORD) ?? []).some(looksAlike)
    ? [`${inert(k, 40)} holds letters from another alphabet, or full-width ones, mixed with Latin letters: they can look like other letters, so check it letter by letter`] : []));
}

/** What one argument may take on the card. Each is cut by itself: cut as one line, a long first argument pushed the others
 *  (the role being granted, say) off an approval. An agent's arguments are the fields of a flat pack schema, so the
 *  line stays bounded. */
const ARG_SHOWN = 200;

function shownArgs(args: unknown): { text: string; cut: string[] } {
  if (!args || typeof args !== "object" || Array.isArray(args)) return { text: inert(args, 240), cut: [] };
  const cut: string[] = [];
  const parts = Object.entries(args).map(([k, v]) => {
    const t = JSON.stringify(v ?? null);
    if (t.length > ARG_SHOWN) cut.push(inert(k, 40));
    return `${JSON.stringify(k)}:${t.length > ARG_SHOWN ? `${t.slice(0, ARG_SHOWN)}... (${t.length - ARG_SHOWN} more characters)` : t}`;
  });
  return { text: inert(`{${parts.join(",")}}`, Infinity), cut };
}

export function proposalRationale(r: AgentResult, action: ToolCall): Rationale {
  const f = r.final;
  const args = shownArgs(action.args);
  const act = `${inert(action.tool, 64)} ${args.text}`;
  const conclusion = f ? `${f.verdict.toUpperCase()} / ${f.severity} / confidence ${f.confidence.toFixed(2)}: ${inert(f.summary, 240)}` : `the investigation did not conclude (${inert(r.stop_reason, 40)})`;
  const findings = f?.findings.length ? f.findings : f ? [{ claim: f.summary, citations: f.citations }] : [];
  const supporting = findings.map((x) => `${inert(x.claim, 200)} (${x.citations.map((c) => inert(c, 20)).join(", ")})`);
  const cited = new Set(findings.flatMap((x) => x.citations));
  const evidence = r.observations.filter((o) => cited.has(o.id)).map((o) => `${o.id}: ${inert(o.tool, 64)} ${inert(o.args, 120)} -> ${o.error ? `error ${inert(o.error, 120)}` : inert(o.result, 200)}`);
  const caution: string[] = [];
  if (args.cut.length) caution.push(`not shown whole here: ${args.cut.join(", ")}. Read the whole value in the request listed with this approval before you approve`);
  if (!f) caution.push("there is no conclusion behind this proposal");
  else if (f.confidence < 0.6) caution.push(`low confidence (${f.confidence.toFixed(2)})`);
  if (f && (f.verdict === "benign" || f.verdict === "unknown")) caution.push(`the AI's own verdict is ${f.verdict}, yet it proposes to act`);
  if (r.floor?.disagreements.length) caution.push(`the deterministic rules disagree: they read ${r.floor.verdict} / ${r.floor.severity}`);
  if (!evidence.length) caution.push("no lookup result supports this; it rests on the event text alone");
  const where = (r.proposal_sources?.[r.proposed_actions.indexOf(action)] ?? []).map(describe);
  caution.push(...where.flatMap((w) => w.doubt ?? []));
  caution.push(...lookAlikes(action.args));
  const refused = r.trace.filter((t) => t.kind === "refused").length;
  if (refused) caution.push(`${refused} tool call(s) were refused during this investigation (possible injection)`);
  const if_rejected = "nothing is sent; the run records the rejection and the case stays open for a human decision";
  const text = [
    `Approve: ${act}`, `Because: ${conclusion}`,
    ...(supporting.length ? ["Findings:", ...supporting.map((s) => `- ${s}`)] : []),
    ...(evidence.length ? ["Evidence:", ...evidence.map((e) => `- ${e}`)] : []),
    ...(where.length ? ["Where the values come from:", ...where.map((w) => `- ${w.line}`)] : []),
    ...(caution.length ? ["Check before approving:", ...caution.map((c) => `- ${c}`)] : []),
    `If you reject: ${if_rejected}.`, args.cut.length ? "AI output is untrusted; the action runs with the whole arguments, and not all of them fit above." : "AI output is untrusted; the action runs with exactly the arguments shown.",
  ].join("\n");
  return { action: act, conclusion, supporting, evidence, caution, if_rejected, text };
}
