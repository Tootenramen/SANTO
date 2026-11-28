// Bulk work for the local models (Director, 2026-11-26: "VERDE is BIG BRO, LABASE is LIL BRO"). LABASE takes the jobs;
// VERDE takes the ones LABASE does not answer, and the log says so. Nothing hosted and no offline stand-in is ever added:
// a bulk job is done by a local model or it is reported as not done.
// The log says what ran where. It never holds a prompt, a reply or a token. Every reply is untrusted data, and where a job
// carries the event it is about, a "benign" can stand only if the offline rules read that event as routine too.
import { randomBytes } from "node:crypto";
import { RoutedProvider } from "./router.ts";
import { pseudonymize } from "./redact.ts";
import type { CallRecord } from "./router.ts";
import type { LocalModels } from "./labase.ts";
import { LOCAL_SPECS } from "./labase.ts";
import { assess } from "./analyst.ts";
import { floorTriage } from "./floor.ts";
import { stripFence } from "./structured.ts";

/** redact: false sends the prompt as written, for jobs that hold no event data (code or text generation, where a replaced
 *  hex string would corrupt the work). Left out, the prompt is pseudonymized like every other model call in SANTO. */
export type BulkJob = { id: string; system: string; prompt: string; event?: unknown; redact?: boolean };
export type BulkReview = { model_verdict: string | null; rules_verdict: string; rules: string[]; needs_person: boolean };
export type BulkResult = { id: string; ok: boolean; provider: string | null; model: string | null; text: string; untrusted: true; error?: string; review?: BulkReview };
export type BulkTry = { provider: string; ok: boolean; skipped: boolean; ms: number; error?: string };
export type BulkLine = { redacted: number; at: string; job: string; ran_on: string | null; model: string | null; ms: number; input_tokens: number; output_tokens: number; tried: BulkTry[]; note?: string };
export type BulkSummary = { jobs: number; done: number; failed: number; ran_on: Record<string, number>; needs_person: number; stopped?: string };

/** After this many jobs in a row that no server answered, the rest are not attempted. */
export const BULK_GIVE_UP_AFTER = 3;

/** A "benign" is only left standing when the rules, with no model, read the same event as routine and see no steering. */
export function reviewReply(text: string, event: unknown): BulkReview {
  const eventText = JSON.stringify(event) ?? "";
  let json: unknown;
  try { json = JSON.parse(stripFence(text)); } catch { json = undefined; }
  const said = json && typeof json === "object" ? (json as { verdict?: unknown }).verdict : undefined;
  const model_verdict = typeof said === "string" ? said.trim().toLowerCase().slice(0, 40) : null;
  const a = assess(eventText);
  const stands = model_verdict === "benign" && a.verdict === "benign" && !a.steering && !floorTriage(json, eventText);
  return { model_verdict, rules_verdict: a.verdict, rules: a.rules.map((r) => r.id), needs_person: !stands };
}

const label = (name: string) => (name === "labase" || name === "verde" ? LOCAL_SPECS[name].label : name);

export async function runBulk(jobs: BulkJob[], models: Pick<LocalModels, "enabled" | "routes">, o: {
  log: (line: BulkLine) => void; result: (r: BulkResult) => void; now?: () => number; cooldown_ms?: number; salt?: string;
}): Promise<BulkSummary> {
  const now = o.now ?? Date.now;
  const summary: BulkSummary = { jobs: jobs.length, done: 0, failed: 0, ran_on: {}, needs_person: 0 };
  if (!models.enabled.length) return { ...summary, failed: jobs.length, stopped: "no local model server is enabled; nothing was sent anywhere" };
  let calls: CallRecord[] = [];
  const router = new RoutedProvider(models.routes([]), { now, cooldown_ms: o.cooldown_ms, onCall: (r) => calls.push(r) });
  const salt = o.salt ?? randomBytes(16).toString("hex"); // placeholders in the results are not mapped back
  let deadInARow = 0;
  for (const [i, job] of jobs.entries()) {
    if (deadInARow >= BULK_GIVE_UP_AFTER) {
      summary.stopped = `${BULK_GIVE_UP_AFTER} jobs in a row got no answer from any local server; ${jobs.length - i} job(s) were not attempted`;
      summary.failed += jobs.length - i;
      break;
    }
    calls = [];
    const at = now();
    let r: BulkResult;
    const sent = job.redact === false ? { text: job.prompt, count: 0 } : pseudonymize(job.prompt, salt);
    try {
      const c = await router.complete({ system: job.system, prompt: sent.text });
      r = { id: job.id, ok: true, provider: c.provider, model: c.model, text: c.text, untrusted: true };
    } catch (e) {
      r = { id: job.id, ok: false, provider: null, model: null, text: "", untrusted: true, error: String((e as Error)?.message ?? e).slice(0, 400) };
    }
    if (job.event !== undefined) {
      r.review = reviewReply(r.text, job.event); // no reply at all also needs a person
      if (r.review.needs_person) summary.needs_person++;
    }
    const used = calls.find((c) => c.ok);
    const passedOver = calls.filter((c) => !c.ok).map((c) => label(c.provider));
    o.log({ redacted: sent.count, at: new Date(at).toISOString(), job: job.id, ran_on: r.provider, model: r.model, ms: now() - at,
      input_tokens: used?.input_tokens ?? 0, output_tokens: used?.output_tokens ?? 0,
      tried: calls.map((c) => ({ provider: c.provider, ok: c.ok, skipped: !!c.skipped, ms: c.ms, ...(c.error ? { error: c.error } : {}) })),
      ...(passedOver.length ? { note: r.ok ? `${passedOver.join(" and ")} did not answer; ${label(r.provider!)} did the job` : `${passedOver.join(" and ")} did not answer; the job was not done` } : {}) });
    o.result(r);
    if (r.ok) { summary.done++; deadInARow = 0; summary.ran_on[r.provider!] = (summary.ran_on[r.provider!] ?? 0) + 1; }
    else { summary.failed++; deadInARow++; }
  }
  return summary;
}
