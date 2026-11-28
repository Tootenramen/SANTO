// "Light in, color out" (APP-2, server side): every stored event has an answer, with no workflow built. It is the offline
// analyst's named rules read over the event: no model, no network, no cost, the same result every time. It is computed
// when the event is read, so it writes nothing, starts nothing and can close nothing. The briefing is made only of this
// product's own words (rule labels and guidance); the one piece of event text, the title, is flattened to a single line.
import { assess } from "./ai/analyst.ts";
import type { Severity, Verdict } from "./ai/analyst.ts";
import { nextChecks } from "./ai/guidance.ts";
import { oneLine, sanitizeUntrusted } from "./ai/harden.ts";
import type { EventScope } from "./engine/engine.ts";
import type { DatabaseSync } from "node:sqlite";
import type { Cases } from "./store/cases.ts";

export type Answer = {
  title: string;
  verdict: Verdict; severity: Severity; confidence: number;
  headline: string;
  /** The rules that fired, by tactic, label and id. Empty means nothing matched, which is not the same as safe. */
  why: string[];
  next_checks: { tactic: string; check: string[]; false_positives: string[] }[];
  briefing: string;
  /** false when part of the event was not read; an unread part can never be called benign. */
  complete: boolean;
  source: "offline-rules";
};

/** Characters of the event the rules read. Rule matching is linear: the worst hostile 1 MiB body took 342 ms. */
export const ANSWER_MAX_CHARS = 1_048_576;

const TITLE_PATHS = [["title"], ["alert", "title"], ["alert", "name"], ["rule", "name"], ["rule", "description"], ["name"], ["subject"], ["email", "subject"], ["summary"], ["message"], ["text"]];

export function titleOf(body: unknown, fallback: string): string {
  for (const path of TITLE_PATHS) {
    let v: unknown = body;
    for (const k of path) v = v && typeof v === "object" && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined;
    if (typeof v !== "string") continue;
    const t = oneLine(v.slice(0, 400)).trim();
    if (t) return t.length > 120 ? `${t.slice(0, 117)}...` : t;
  }
  return fallback;
}

const HEADLINE: Record<Verdict, string> = {
  malicious: "The rules read this as malicious.",
  suspicious: "The rules read this as suspicious.",
  benign: "The rules read this as routine. That is not proof.",
  unknown: "The rules cannot call this one. A person should read it.",
};

/** Characters of a plain-text body that parseBody keeps; anything after them never reaches the parsed event. */
const TEXT_KEPT = 200_000;

/** "key: value" pairs written in a valid JSON document: every colon outside a string. */
function writtenPairs(json: string): number {
  let n = 0, inString = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (inString) { if (c === "\\") i++; else if (c === '"') inString = false; }
    else if (c === '"') inString = true;
    else if (c === ":") n++;
  }
  return n;
}

/**
 * Why the rules may not have seen the whole event, or "" when they provably did. An attack found in part of an event is
 * still an attack; "routine" is a claim about all of it. The limits are the field reader's (analyst.ts `Fields`).
 */
function unreadPart(ev: EventScope, raw: string): string {
  if (Object.keys(ev.query ?? {}).length) return "the query string was not read";
  if (ev.content_type.toLowerCase().startsWith("message/rfc822")) return "mail is only partly read (attachments are never opened and long parts are cut)";
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch {
    if (ev.content_type.toLowerCase().includes("x-www-form-urlencoded")) return "a form body keeps only the last value of a repeated field";
    return raw.length > TEXT_KEPT ? `only the first ${TEXT_KEPT} characters of the text were kept` : "";
  }
  let pairs = 0;
  const todo: [unknown, number][] = [[parsed, 0]];
  while (todo.length) {
    const [v, depth] = todo.pop()!;
    if (!v || typeof v !== "object") continue;
    const kids = Object.values(v);
    if (depth > 7 || kids.length > (Array.isArray(v) ? 200 : 500)) return "the body is larger or deeper than the field rules read";
    if (!Array.isArray(v)) pairs += kids.length;
    for (const k of kids) todo.push([k, depth + 1]);
  }
  return writtenPairs(raw) === pairs ? "" : "a repeated key hides an earlier value";
}

const WEIGHT = { malicious: 2, suspicious: 1, benign: 0, unknown: 0 } as const;
const BAND = { low: 0, medium: 1, high: 2, critical: 3 } as const;

export function answerFor(ev: EventScope, raw: Uint8Array): Answer {
  let text = "", unread = "";
  const body = ev.body as { binary?: unknown } | null;
  if (body && typeof body === "object" && body.binary === true) unread = "the body is binary and was not read";
  else {
    try { text = JSON.stringify(ev.body) ?? ""; } catch { unread = "the body could not be read (nested too deeply)"; }
    if (text.length > ANSWER_MAX_CHARS) { text = text.slice(0, ANSWER_MAX_CHARS); unread = `only the first ${ANSWER_MAX_CHARS} characters were read`; }
  }
  // The rules read the parsed event AND the bytes as sent: parsing drops things (cut text, repeated keys, mail parts), and
  // whichever reading finds more of an attack is the answer.
  const sent = Buffer.from(raw).toString("utf8");
  const binary = !!body && typeof body === "object" && body.binary === true;
  if (!unread && sent.length > ANSWER_MAX_CHARS) unread = `only the first ${ANSWER_MAX_CHARS} characters were read`;
  // A zero-width character inside a word hides it from a rule while a person still reads the word: remove them first.
  const shown = sanitizeUntrusted(text), asSent = sanitizeUntrusted(sent.slice(0, ANSWER_MAX_CHARS));
  const parsedReading = assess(shown.text);
  const rawReading = binary ? parsedReading : assess(asSent.text);
  const worse = WEIGHT[rawReading.verdict] - WEIGHT[parsedReading.verdict] || BAND[rawReading.severity] - BAND[parsedReading.severity];
  const a = worse > 0 ? rawReading : parsedReading;
  if (!unread) unread = unreadPart(ev, sent);
  if (!unread && (shown.invisible || asSent.invisible)) unread = "it contains invisible characters, which can change what a person or a rule sees";
  const verdict: Verdict = unread && a.verdict === "benign" ? "unknown" : a.verdict;
  const confidence = unread ? Math.min(a.confidence, 0.5) : a.confidence;
  const why = [...a.reasons.filter((r) => r !== "no known pattern matched and enrichment was silent"), ...(unread ? [`not everything was read: ${unread}`] : [])];
  const next_checks = nextChecks(a.reasons).map((n) => ({ tactic: n.tactic, check: n.guide.check, false_positives: n.guide.false_positives }));
  const headline = HEADLINE[verdict];
  const briefing = [
    `${headline} Severity ${a.severity}, confidence ${confidence.toFixed(2)}.`,
    ...(why.length ? ["Why:", ...why.map((w) => `- ${w}`)] : ["No known pattern matched. That does not make it safe."]),
    ...(next_checks.length ? ["Check next:", ...next_checks.flatMap((n) => n.check.slice(0, 2).map((c) => `- ${c}`))] : []),
    "Read by offline rules (the event body; request headers are not read): no model was used, nothing left this machine, and nothing was changed or closed.",
  ].join("\n");
  return { title: titleOf(ev.body, `Event ${ev.id}`), verdict, severity: a.severity, confidence, headline, why, next_checks, briefing, complete: !unread, source: "offline-rules" };
}

/**
 * A person opens the case: its title and severity come from the answer, and the briefing is its first note. One event gets
 * one case from here, so a second press (or a workflow that already opened one) returns that case instead of a duplicate.
 */
export function caseFromEvent(db: DatabaseSync, cases: Cases, ev: EventScope, actor: string): { case_id: string; created: boolean } {
  const had = db.prepare("SELECT id FROM cases WHERE event_id=? AND status != 'merged' ORDER BY created_at LIMIT 1").get(ev.id) as { id: string } | undefined;
  if (had) return { case_id: had.id, created: false };
  const stored = db.prepare("SELECT body FROM events WHERE id=?").get(ev.id) as { body: Uint8Array };
  const a = answerFor(ev, stored.body);
  const case_id = cases.create({ title: a.title, severity: a.severity, event_id: ev.id, tags: ["from-answer"], actor });
  cases.comment(case_id, a.briefing, "offline-rules");
  return { case_id, created: true };
}
