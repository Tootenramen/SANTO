// AI-7 structured output. A model reply is parsed as JSON and validated against a schema (the same closed,
// regex-free schema subset packs use). One repair attempt is allowed: the model is told WHAT was wrong (paths and
// rules, reduced to a safe alphabet since keys in its reply are model-controlled) and asked again. Valid or not, the result is
// untrusted: validation bounds its shape, never its truth.
import type { AIProvider, Completion } from "./provider.ts";
import { validate, checkSchema } from "../packs/schema.ts";
import type { Schema } from "../packs/schema.ts";
import { parseJsonExact } from "../hooks/exact_json.ts";

export type Structured = { ok: boolean; value?: unknown; errors: string[]; attempts: number; completions: Completion[] };

/** A reply without its Markdown code fence. Linear: a single regex for the closing fence backtracked quadratically on
 *  long blank runs, and a reply is model output that injected event text can steer. */
export function stripFence(text: string): string {
  const t = text.trim().replace(/^```(?:json)?\s*/, "");
  return t.endsWith("```") ? t.slice(0, -3).trimEnd() : t;
}

/** A reply's large whole numbers stay as their digits, as events' do: a rounded id would name somebody else. */
export function parseJsonReply(text: string): { value?: unknown; error?: string } {
  const t = stripFence(text);
  try { return { value: parseJsonExact(t) }; } catch { /* fall through */ }
  // Prose around one object: take the outermost {...} once, nothing cleverer.
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return { value: parseJsonExact(t.slice(a, b + 1)) }; } catch { /* fall through */ } }
  return { error: "reply is not JSON" };
}

export function checkOutput(value: unknown, schema: Schema): string[] { return validate(value, schema, "output"); }

export async function completeStructured(provider: AIProvider, req: { system: string; prompt: string; triage?: boolean }, schema: Schema, o: { repairs?: number } = {}): Promise<Structured> {
  const bad = checkSchema(schema);
  if (bad.length) throw new Error(`output schema invalid: ${bad.join("; ")}`);
  const repairs = Math.max(0, Math.min(o.repairs ?? 1, 2));
  const completions: Completion[] = [];
  let prompt = req.prompt, errors: string[] = [];
  for (let attempt = 1; attempt <= repairs + 1; attempt++) {
    const c = await provider.complete({ system: req.system, prompt, triage: req.triage });
    completions.push(c);
    const p = parseJsonReply(c.text);
    errors = p.error ? [p.error] : checkOutput(p.value, schema);
    if (!errors.length) return { ok: true, value: p.value, errors: [], attempts: attempt, completions };
    // The notice goes BEFORE the original prompt: providers treat everything from the first fence on as data. Error
    // text can quote keys the model chose, so it is reduced to a path-and-rule alphabet before it is repeated.
    const safe = errors.slice(0, 10).map((e) => e.replace(/[^A-Za-z0-9_.\[\]:, "-]/g, "?").slice(0, 160));
    prompt = `Your previous reply did not match the required JSON schema. Reply with ONLY one JSON value that matches it.\n` +
      `Schema: ${JSON.stringify(schema).slice(0, 4000)}\nProblems: ${safe.join(" | ")}\n\n${req.prompt}`;
  }
  return { ok: false, errors, attempts: repairs + 1, completions };
}

/** The triage shape the engine's ai step asks for; the offline provider satisfies it. */
export const TRIAGE_SCHEMA: Schema = {
  type: "object", required: ["summary", "severity", "indicators"],
  properties: {
    summary: { type: "string", maxLength: 2000 },
    severity: { type: "string", enum: ["low", "medium", "high", "critical"] },
    indicators: { type: "array", maxItems: 50, items: { type: "string", maxLength: 500 } },
    suggested_actions: { type: "array", maxItems: 20, items: { type: "string", maxLength: 300 } },
    confidence: { type: "number", minimum: 0, maximum: 1 },
  },
};
