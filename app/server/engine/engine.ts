// Workflow engine. Workflows are declarative JSON: a trigger (hook + condition) and a FLAT list of steps, each with an
// optional `when` guard. Flat means every run is resumable from an integer cursor (needed for human approval gates) and
// can never loop. Security rules enforced here:
//   * AI output is untrusted: it is taint-tracked, and an http step that uses tainted values only runs after a human
//     approval step that comes later in the workflow than the AI step.
//   * Secrets are available only inside http steps and are masked in everything that is recorded.
//   * Every run, step, approval and decision is appended to the hash-chained audit log.
import type { RunGate } from "./run_gate.ts";
import { parseJsonExact } from "../hooks/exact_json.ts";
import type { DatabaseSync } from "node:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { id, Audit, canon, auditScope } from "../store/db.ts";
import { checkExpr, checkTemplates, evalExpr, resolve, orArms, pathsIn, templatesIn, ExprError } from "./expr.ts";
import type { Ctx } from "./expr.ts";
import { buildUrl } from "./url_path.ts";
import { escapeFields } from "../packs/escape.ts";
import { clipText } from "../packs/clip.ts";
import type { EscapeFormat } from "../packs/escape.ts";
import { pseudonymize } from "../ai/redact.ts";
import { DISMISSALS, floorTriage } from "../ai/floor.ts";
import type { TriageFloor } from "../ai/floor.ts";
import { titleOf } from "../answer.ts";
import { band3 } from "../ai/analyst.ts";
import { SYSTEM_GUARD, OfflineProvider } from "../ai/provider.ts";
import type { AIProvider, Completion } from "../ai/provider.ts";
import { withWorkflowBudget, workflowSpendToday } from "../ai/wfbudget.ts";
import { proposalRationale } from "../ai/rationale.ts";
import { retroHunt } from "../ai/hunt.ts";
import { replayAgent } from "../ai/replay.ts";
import type { AgentResult } from "../ai/agent.ts";
import { completeStructured, stripFence } from "../ai/structured.ts";
import { checkSchema } from "../packs/schema.ts";
import type { Schema } from "../packs/schema.ts";
import { safeFetch, checkUrl, SsrfError, validateHostPatterns } from "../security/ssrf.ts";
import type { PackRegistry, PackConfig } from "../packs/packs.ts";
import { validate, blankInputs } from "../packs/schema.ts";
import { TokenCache, formEncode, sigv4, duoSign, tokenFrom, tokenRequest } from "../packs/auth.ts";
import type { OAuth2Auth, SigV4Auth, DuoAuth } from "../packs/auth.ts";
import { checkRetry, retryPolicy, backoffDelay, retryClass, parseCron } from "./control.ts";
import { runAgent } from "../ai/agent.ts";
import { isBuiltinTool, relatedEvents } from "../ai/correlate.ts";
import { toolsFromPacks, validateAgentStep, limitsOf, isReadOnly, ACTING_STEPS } from "../ai/agent_step.ts";
import { sodViolation } from "../security/authz.ts";
import type { Cases } from "../store/cases.ts";
import type { Tables } from "../store/tables.ts";
import { maskTaskLinks, TASK_LIMITS } from "../store/tasks.ts";
import { seal, open as openSealed } from "../security/secrets.ts";
import type { Tasks } from "../store/tasks.ts";

export type Step = { id: string; type: string; when?: string; continue_on_error?: boolean; [k: string]: unknown };
/** `egress.allow`: host patterns raw http steps may reach (every redirect hop). Absent = any public host. */
export type Workflow = { id: string; name: string; trigger: { hook: string; when?: string; schedule?: string }; steps: Step[]; egress?: { allow: string[] }; separation_of_duties?: boolean; limits?: { max_runs_per_minute?: number; on_limit?: "skip" | "pause"; max_actions_per_hour?: number } };
export type EventScope = { id: string; hook: string; method: string; content_type: string; received_at: number; headers: Record<string, string>; query: Record<string, string>; body: unknown; raw_sha256: string };

export const STEP_TYPES = ["set", "http", "ai", "approval", "case", "log", "action", "foreach", "parallel", "wait", "agent", "lookup", "table_upsert", "table_delete", "run_workflow", "ask"] as const;
/** Step types allowed inside foreach.do and parallel.branches: no gates, no nesting, no waiting. */
const INNER_TYPES = new Set(["http", "action", "log", "ai", "case", "lookup", "table_upsert", "table_delete"]);
/** Hard ceilings. Workflow values are clamped to these; tests pin them. */
export const LIMITS = { foreachMaxItems: 1000, foreachDefaultItems: 100, foreachConcurrency: 10, parallelBranches: 10, waitMaxSeconds: 7 * 24 * 3600, callDepth: 5 } as const;
/** AI-16 automatic hunt limits. The sweep is synchronous and admin shares the event loop with ingress, so alerts must not be able
 *  to schedule it without bound. Since c123b84 it is one linear pass (measured: 59 ms at a 20 MB budget; worst single alert
 *  found 2.5 s at 1 MB, so about 0.6 s at 256 KB). Past maxBytes the report says the search was partial. */
export const AUTO_HUNT = { maxBytes: 20_000_000, maxAlertBytes: 262_144, minIntervalMs: 5_000 } as const;
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const MAX_STEPS = 50;
const RUN_DEADLINE_MS = 5 * 60_000;
const MAX_JSON = 200_000;

/** Problems with a workflow. With a pack registry, `action` steps are checked against the loaded packs too. */
export function validateWorkflow(w: unknown, packs?: PackRegistry): string[] {
  const errs: string[] = [];
  const x = w as Workflow;
  if (!x || typeof x !== "object") return ["workflow must be an object"];
  if (typeof x.id !== "string" || !ID_RE.test(x.id)) errs.push("id must match [a-z0-9][a-z0-9_-]{0,39}");
  if (typeof x.name !== "string" || !x.name) errs.push("name required");
  const sched = (x.trigger as { schedule?: unknown } | undefined)?.schedule;
  if (!x.trigger || (typeof x.trigger.hook !== "string") === (sched === undefined)) errs.push("trigger needs exactly one of hook (a hook id or *) or schedule (cron, UTC)");
  if (sched !== undefined) { try { parseCron(sched as string); } catch (e) { errs.push(`trigger.schedule: ${(e as Error).message}`); } }
  try { if (x.trigger?.when) checkExpr(x.trigger.when); } catch (e) { errs.push(`trigger.when: ${(e as Error).message}`); }
  const lim = (x as { limits?: { max_runs_per_minute?: unknown; on_limit?: unknown; max_actions_per_hour?: unknown } }).limits;
  if (lim !== undefined) {
    if (!lim || typeof lim !== "object" || Array.isArray(lim)) errs.push("limits must be an object");
    else {
      const extra = Object.keys(lim).filter((k) => !["max_runs_per_minute", "on_limit", "max_actions_per_hour"].includes(k));
      if (extra.length) errs.push(`limits: unknown key(s) ${extra.join(", ")}`);
      const n = lim.max_runs_per_minute, a = lim.max_actions_per_hour;
      if (n === undefined && a === undefined) errs.push("limits needs max_runs_per_minute and/or max_actions_per_hour");
      if (n !== undefined && !(Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 10_000)) errs.push("limits.max_runs_per_minute must be an integer 1..10000");
      if (a !== undefined && !(Number.isInteger(a) && (a as number) >= 1 && (a as number) <= 1_000_000)) errs.push("limits.max_actions_per_hour must be an integer 1..1000000");
      if (lim.on_limit !== undefined && lim.on_limit !== "skip" && lim.on_limit !== "pause") errs.push('limits.on_limit must be "skip" or "pause"');
    }
  }
  if (!Array.isArray(x.steps) || x.steps.length === 0) return [...errs, "steps must be a non-empty array"];
  if (x.steps.length > MAX_STEPS) errs.push(`at most ${MAX_STEPS} steps`);
  if (x.separation_of_duties !== undefined && typeof x.separation_of_duties !== "boolean") errs.push("separation_of_duties must be true or false");
  const allow = x.egress?.allow;
  if (x.egress !== undefined) errs.push(...(x.egress && typeof x.egress === "object" ? validateHostPatterns(allow) : ["egress must be { allow: [host patterns] }"]));
  const seen = new Set<string>();
  const checkStep = (s: Step, at: string, i: number, inner: boolean) => {
    if (inner && !INNER_TYPES.has(s.type)) { errs.push(`${at}.type must be one of ${[...INNER_TYPES].join(", ")} inside foreach/parallel`); return; }
    if (!(STEP_TYPES as readonly string[]).includes(s.type)) errs.push(`${at}.type must be one of ${STEP_TYPES.join(", ")}`);
    try { if (s.when) checkExpr(s.when); checkTemplates({ ...s, id: undefined, type: undefined, when: undefined, do: undefined, branches: undefined }); } catch (e) { errs.push(`${at}: ${(e as Error).message}`); }
    if (s.fail_at_end !== undefined) {
      if (typeof s.fail_at_end !== "boolean") errs.push(`${at}.fail_at_end must be true or false`);
      else if (s.fail_at_end && inner) errs.push(`${at}.fail_at_end is for top-level steps, not inside foreach/parallel`);
      else if (s.fail_at_end && s.continue_on_error !== true) errs.push(`${at}.fail_at_end needs continue_on_error: true`);
    }
    if (s.retry !== undefined) {
      if (s.type !== "http" && s.type !== "action") errs.push(`${at}.retry: only http and action steps retry`);
      errs.push(...checkRetry(s.retry).map((e) => `${at}.${e}`));
    }
    if (s.type === "foreach") {
      if (typeof s.items !== "string") errs.push(`${at}.items required (a template that yields an array)`);
      if (s.max_items !== undefined && (!Number.isInteger(s.max_items) || (s.max_items as number) < 1 || (s.max_items as number) > LIMITS.foreachMaxItems)) errs.push(`${at}.max_items must be 1..${LIMITS.foreachMaxItems}`);
      if (s.concurrency !== undefined && (!Number.isInteger(s.concurrency) || (s.concurrency as number) < 1 || (s.concurrency as number) > LIMITS.foreachConcurrency)) errs.push(`${at}.concurrency must be 1..${LIMITS.foreachConcurrency}`);
      if (!s.do || typeof s.do !== "object" || Array.isArray(s.do)) errs.push(`${at}.do required (one step, without id)`);
      else checkStep({ ...(s.do as Step), id: s.id }, `${at}.do`, i, true);
    }
    if (s.type === "parallel") {
      const b = s.branches as Step[];
      if (!Array.isArray(b) || b.length < 1 || b.length > LIMITS.parallelBranches) errs.push(`${at}.branches must be 1..${LIMITS.parallelBranches} steps`);
      else b.forEach((br, j) => {
        if (!br || typeof br.id !== "string" || !ID_RE.test(br.id)) { errs.push(`${at}.branches[${j}].id invalid`); return; }
        if (seen.has(br.id)) errs.push(`${at}.branches[${j}].id duplicate "${br.id}"`);
        seen.add(br.id);
        checkStep(br, `${at}.branches[${j}]`, i, true);
      });
    }
    if (s.type === "case" && s.correlate !== undefined) {
      const c = s.correlate as { key?: unknown; window_s?: unknown } | null;
      if (!c || typeof c !== "object" || typeof c.key !== "string" || !c.key) errs.push(`${at}.correlate.key required (a template, e.g. "{{ event.body.user }}")`);
      if (c?.window_s !== undefined && !(Number.isInteger(c.window_s) && (c.window_s as number) >= 60 && (c.window_s as number) <= 30 * 86_400)) errs.push(`${at}.correlate.window_s must be an integer 60..2592000`);
    }
    if (s.type === "ask") {
      // PAR-9: a typed question for someone outside the console, answered through a one-time link (server/store/tasks.ts).
      const fe = checkSchema(s.form, `${at}.form`);
      errs.push(...fe);
      if (!fe.length && (s.form as { type?: unknown }).type !== "object") errs.push(`${at}.form must be an object schema`);
      if (typeof s.title !== "string") errs.push(`${at}.title required`);
      if (s.message !== undefined && typeof s.message !== "string") errs.push(`${at}.message must be a string`);
      if (s.taint !== undefined && typeof s.taint !== "boolean") errs.push(`${at}.taint must be true or false`);
      if (s.ttl_s !== undefined && !(Number.isInteger(s.ttl_s) && (s.ttl_s as number) >= 60 && (s.ttl_s as number) <= TASK_LIMITS.maxTtlS)) errs.push(`${at}.ttl_s must be an integer 60..${TASK_LIMITS.maxTtlS}`);
      if (s.remind !== undefined) {
        // One reminder, sent through a declared http/action step if the task is still open after after_s.
        const rm = s.remind as { after_s?: unknown; step?: unknown } | null;
        if (!rm || typeof rm !== "object" || !Number.isInteger(rm.after_s) || (rm.after_s as number) < 60) errs.push(`${at}.remind.after_s must be an integer >= 60`);
        const st = rm?.step as Step | undefined;
        if (!st || typeof st !== "object" || (st.type !== "http" && st.type !== "action")) errs.push(`${at}.remind.step must be an http or action step`);
        else checkStep({ ...st, id: `${s.id}_remind` }, `${at}.remind.step`, i, true);
      }
    }
    if (s.type === "wait" && s.task !== undefined) {
      if (typeof s.task !== "string") errs.push(`${at}.task must be a template naming an ask step's task_id`);
      if (s.seconds !== undefined) errs.push(`${at}: wait takes seconds OR task, not both`);
    } else if (s.type === "wait" && !(typeof s.seconds === "string" ||(typeof s.seconds === "number" && s.seconds >= 0 && s.seconds <= LIMITS.waitMaxSeconds))) errs.push(`${at}.seconds must be 0..${LIMITS.waitMaxSeconds} (or a template)`);
    if ((s.type === "lookup" || s.type === "table_upsert" || s.type === "table_delete")) {
      if (typeof s.table !== "string" || !/^[a-z][a-z0-9_]{0,39}$/.test(s.table)) errs.push(`${at}.table must name a data table ([a-z][a-z0-9_]{0,39})`);
      if (s.key === undefined) errs.push(`${at}.key required`);
      if (s.type === "table_upsert" && s.value === undefined) errs.push(`${at}.value required`);
      if (s.ttl_s !== undefined && !(typeof s.ttl_s === "string" || (typeof s.ttl_s === "number" && s.ttl_s > 0))) errs.push(`${at}.ttl_s must be a positive number of seconds`);
    }
    if (s.type === "run_workflow" && (typeof s.workflow !== "string" || !/^[a-z0-9_-]{1,64}$/.test(s.workflow))) errs.push(`${at}.workflow must be a workflow id`);
    if (s.type === "run_workflow" && s.workflow === x.id) errs.push(`${at}.workflow cannot call itself`);
    // Any other key is ignored, so a misspelled one would set nothing and every later read of it would be empty.
    if (s.type === "set" && (!s.vars || typeof s.vars !== "object" || Array.isArray(s.vars))) errs.push(`${at}.vars required: an object of names and values`);
    if (s.type === "http" && typeof s.url !== "string") errs.push(`${at}.url required`);
    if (s.type === "http" && typeof s.url === "string" && !s.url.includes("{{") && Array.isArray(allow)) {
      try { checkUrl(new URL(s.url), { allowPrivate: true, allowHosts: allow }); } catch { errs.push(`${at}.url host is not in egress.allow`); }
    }
    if (s.type === "ai" && typeof s.instruction !== "string") errs.push(`${at}.instruction required`);
    if (s.type === "ai" && s.output_schema !== undefined) errs.push(...checkSchema(s.output_schema, `${at}.output_schema`));
    // AI-15: a daily dollar cap for this workflow's AI. A cap that cannot be read must not silently mean "no cap".
    if ((s.type === "ai" || s.type === "agent") && s.budget_usd_per_day !== undefined && !(typeof s.budget_usd_per_day === "number" && Number.isFinite(s.budget_usd_per_day) && s.budget_usd_per_day >= 0)) errs.push(`${at}.budget_usd_per_day must be a number >= 0`);
    if (s.type === "approval" && typeof s.message !== "string") errs.push(`${at}.message required`);
    if (s.type === "approval" && s.continue_on_error) errs.push(`${at}.continue_on_error is not allowed on an approval: a run never gets past an approval that nobody gave`);
    if (s.type === "approval" && s.timeout_s !== undefined && !(Number.isInteger(s.timeout_s) && (s.timeout_s as number) >= 60 && (s.timeout_s as number) <= 30 * 86_400)) errs.push(`${at}.timeout_s must be an integer 60..2592000`);
    if (s.type === "approval" && s.form !== undefined) {
      // PAR-6 human-task form: the approver answers typed fields, validated before the run resumes.
      const fe = checkSchema(s.form, `${at}.form`);
      errs.push(...fe);
      if (!fe.length && (s.form as { type?: unknown }).type !== "object") errs.push(`${at}.form must be an object schema`);
    }
    if (s.type === "agent") {
      for (const e of validateAgentStep(s, packs)) errs.push(`${at}.${e}`);
      if (s.autonomy === "suggest") for (const later of x.steps.slice(i + 1).flatMap((n) => withNested(n))) if (ACTING_STEPS.has(later.type ?? "")) errs.push(`${at}: autonomy suggest means nothing after it may act, but step "${later.id}" is ${later.type}`);
    }
    if (s.type === "action") {
      if (typeof s.action !== "string") errs.push(`${at}.action required ("pack.action")`);
      else if (packs) {
        const a = packs.action(s.action);
        if (!a) errs.push(`${at}.action: no loaded pack provides "${s.action}"`);
        else if (a.action.requires_approval && !x.steps.slice(0, i).some((p) => p?.type === "approval")) errs.push(`${at}: "${s.action}" requires an approval step before it`);
      }
      if (/\{\{[^{}]*\bsecrets\b[^{}]*\}\}/.test(JSON.stringify(s.input ?? null))) errs.push(`${at}.input: secrets are not allowed in action input (the pack declares and injects its own)`);
      if (s.input !== undefined && typeof s.input !== "string" && (typeof s.input !== "object" || s.input === null || Array.isArray(s.input))) errs.push(`${at}.input must be an object or a template`);
    }
  };
  x.steps.forEach((s, i) => {
    const at = `steps[${i}]`;
    if (!s || typeof s.id !== "string" || !ID_RE.test(s.id)) { errs.push(`${at}.id invalid`); return; }
    if (seen.has(s.id)) errs.push(`${at}.id duplicate "${s.id}"`);
    seen.add(s.id);
    checkStep(s, at, i, false);
  });
  return errs;
}

type NestedStep = { id?: string; type?: string; do?: unknown; branches?: unknown; remind?: { step?: unknown } };
/** A step and every step it can run: a loop's body, parallel branches, a task reminder. A nested one keeps its parent's id
 *  if it has none, so a refusal can name it. */
function withNested(v: unknown, parent?: string, depth = 0): NestedStep[] {
  if (!v || typeof v !== "object" || depth > 8) return [];
  const s = v as NestedStep, id = s.id ?? parent;
  const inner = [s.do, ...(Array.isArray(s.branches) ? s.branches : []), s.remind?.step];
  return [{ ...s, id }, ...inner.flatMap((n) => withNested(n, id, depth + 1))];
}

type RunCtx = { unset?: Set<string>;
  /** Set by a dry run only (never by an approval's preview): no request gets a reply, see `NO_REPLY`. */
  replyless?: boolean; event: EventScope; steps: Record<string, { status: string; output?: unknown }>; vars: Record<string, unknown>; taint: Record<string, number>; approvals: number[]; dry?: boolean;
  /** Capability tokens this run minted (ask links), SEALED with the install's capability key: a copied database holds no
   *  working link. Step outputs carry a placeholder (CAP_REF) that only the scope a step resolves against has opened. */
  caps?: ({ task: string; sealed: string } | string)[];
  /** A triage step that did not raise the alarm. If the run ends having shown nothing to anyone and the rules read the event
   *  as an attack, the engine opens a case. */
  unseen?: string;
  /** The first triage step that did raise the alarm, and the last change recorded before it. A word alone puts nothing in
   *  front of anyone: see `showUnseen`. */
  alarmed?: { step: string; irreversible: number; compensations: number };
  /** Failures of `fail_at_end` steps: the run goes on, and ends failed. */
  failures?: string[];
  /** Approval binding: digests of the requests the last approval previewed, by top-level step id. */
  bound?: { approval: string; items: Record<string, string> };
  /** Preview/pre-check simulations only: every outbound request built (nested ones included) is collected here. */
  collect?: BindItem[] };
/** One previewed outbound request: what the approver sees (masked) and the digest the execution must match. */
type BindItem = { step: string; type: string; digest: string; method?: string; url?: string; body_sha256?: string; body_preview?: string; secrets?: string[]; action?: string; input?: unknown; clipped?: string[] };
type ProposalNote = { step: string; tool: string; as_proposed: boolean; text: string };
/** The case a following step would open, as the engine resolves it now. A case step that is not listed is decided later. */
type CasePreview = { step: string; title: string; severity: string; ai_derived: boolean };
type Preview = { binding?: string; items: BindItem[]; complete: boolean; stopped_at?: string; rationale?: ProposalNote[]; cases?: CasePreview[] };
/** A covered request no longer matches what was approved: park on a fresh approval instead of sending it. */
class RebindNeeded extends Error {
  items: BindItem[];
  constructor(items: BindItem[]) { super(`request changed since it was approved (${items.map((i) => i.step).join(", ")}): a fresh approval is required`); this.items = items; }
}
/** Binding key of a request: the step id, or step#index for a foreach item (parallel branches have their own ids). */
const bindKeyOf = (s: Step, base: Ctx) => { const i = (base.scope as { index?: unknown }).index; return typeof i === "number" ? `${s.id}#${i}` : s.id; };
// Binding digests are KEYED (security review of 0b9ba97): the preimage holds secret values and viewers can read the digests,
// so an unkeyed hash would let a short secret fall to an offline dictionary. HMAC-SHA256 under the install's binding key.
export const BINDING_SCHEME = "hmac-sha256/1";
/** Placeholder for a sealed capability inside persisted step outputs: CAP_REF(i) -> opened only in a resolution scope. */
const CAP_REF = (i: number) => `\u27e8cap:${i}\u27e9`;
const CAP_RE = /\u27e8cap:(\d+)\u27e9/g;
const mac = (k: Buffer, s: string) => createHmac("sha256", k).update(s).digest("hex");
const httpDigest = (k: Buffer, q: { method: unknown; url: unknown; headers: unknown; body?: unknown }) => mac(k, canon({ method: q.method, url: q.url, headers: q.headers, body: q.body ?? null }));
const actionDigest = (k: Buffer, ref: string, input: unknown) => mac(k, canon({ action: ref, input: input ?? null }));
const bodyDigest = (k: Buffer, body: unknown) => (body === undefined ? undefined : mac(k, typeof body === "string" ? body : JSON.stringify(body)));
export const PREVIEW_BODY_MAX = 4000;
/** What the approver reads of a request body: this step's secrets and task links masked FIRST, then cut, so a cut can never
 *  leave part of a secret behind. The same masking as the step record; the digest still covers the raw bytes. */
function bodyPreview(body: unknown, masks: string[]): string | undefined {
  if (body === undefined) return undefined;
  const t = maskTaskLinks(maskText(typeof body === "string" ? body : JSON.stringify(body) ?? "", masks));
  return t.length > PREVIEW_BODY_MAX ? `${t.slice(0, PREVIEW_BODY_MAX).toWellFormed()}... [cut: ${t.length} characters in total]` : t;
}
/** True when a stand-in leaves the URL with no host to check. */
const unreadable = (url: string) => url.toUpperCase().includes("UNSET-SECRET-") && (!URL.canParse(url) || new URL(url).host.toUpperCase().includes("UNSET-SECRET-"));

/** What a side effect returns in a dry run: the request was built and policy-checked, never sent. */
const DRY = { status: 0, body: { dry_run: true, sent: false }, truncated: false };
/** What stands where an unset secret would go, only in a dry run that asks for it (a draft's: server/drafted.ts), so a person
 *  sees the requests before they have the key. `RunCtx.unset` exists only there. A real run, the previews an approval binds
 *  to, and every other dry run still fail on an unset secret. */
const UNSET = "UNSET-SECRET-";
type Row = Record<string, unknown>;
export type WfRow = { id: string; json: string; version: number; updated_by?: string | null };
type StepResult = { output?: unknown; input?: unknown; wait?: boolean; wakeAt?: number; masks: string[] };

export type EngineDeps = {
  db: DatabaseSync; audit: Audit; ai: AIProvider; salt: string;
  secrets: { get(name: string, consumer: { workflow?: string; pack?: string }): string | undefined };
  fetcher?: typeof safeFetch; allowPrivate?: boolean; now?: () => number;
  packs?: PackRegistry; packConfig?: (packId: string) => PackConfig | undefined;
  /** Runs executing at once (default 8). */
  maxConcurrent?: number;
  /** Shared by every app in the process, on top of maxConcurrent (PAR-10). */
  runGate?: RunGate;
  /** Queued runs beyond which ingress answers 429 (default 1000). */
  maxBacklog?: number;
  /** Seams for retry tests: backoff sleep and jitter source. */
  sleep?: (ms: number) => Promise<void>; rand?: () => number;
  /** Case management (server/store/cases.ts). Absent = bare case rows (engine-only tests). */
  cases?: Cases;
  tables?: Tables;
  /** PAR-9 end-user tasks (server/store/tasks.ts) and the public base URL their links use (ingress, or SANTO_PUBLIC_URL). */
  tasks?: Tasks; publicUrl?: () => string;
  /** Key for approval-binding digests (app: HKDF of the master key, "santo.binding/1"). */
  bindingKey?: Buffer;
  /** Key sealing capability tokens in ctx_json (app: HKDF of the master key, "santo.cap/1"). */
  capKey?: Buffer;
};
class HttpStatusError extends Error {
  status: number;
  constructor(status: number) { super(`http ${status}`); this.status = status; }
}
/**
 * Resolve a pack's url template. Every interpolated value is percent-encoded EXCEPT `config.*` (operator-set base URLs),
 * so workflow-supplied input like "abc/../admin" or "x?y=z" cannot add segments or a query. Dots are not encoded: a
 * value that would leave a path segment empty, "." or ".." is refused (url_path.ts).
 */
function packUrl(tpl: string, c: Ctx, blank = ""): string {
  return checkedUrl(tpl, (e) => {
    const s = templateText(evalExpr(e, c)) || blank;
    return /^\s*config\.[A-Za-z0-9_]+\s*$/.test(e) ? s : encodeURIComponent(s.toWellFormed());
  });
}
const templateText = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));
/** The URL of an `http` step or a pack call, or an error naming the value that would have moved the request. The value
 *  itself is not repeated: it may be a secret's neighbour, and which one it was is enough to find it. */
function checkedUrl(tpl: string, put: (expr: string) => string): string {
  const made = buildUrl(tpl, put);
  if ("url" in made) return made.url;
  throw new ExprError(`url: {{ ${made.moved} }} would send the request to a different address (in the path it is empty, "." or "..", or holds "?" or "#"), so nothing was sent`);
}

/**
 * Replace every occurrence of each secret in `text`, in every encoding a template could have produced: raw, JSON-escaped,
 * percent-encoded (pack URLs, urlencode()), and form-encoded. Secrets shorter than 4 chars are not masked (too collision-prone).
 */
export function maskText(text: string, masks: string[]): string {
  const variants = new Set<string>();
  for (const m of masks) {
    if (m.length < 4) continue;
    const pct = encodeURIComponent(m.toWellFormed());
    for (const v of [m, JSON.stringify(m).slice(1, -1), pct, pct.replace(/%20/g, "+"), pct.toLowerCase(), JSON.stringify(pct).slice(1, -1)]) variants.add(v);
  }
  let out = text;
  for (const v of [...variants].sort((a, b) => b.length - a.length)) out = out.split(v).join("***");
  return out;
}

/** The run (if any) the current async work belongs to: lets providers attribute token cost to runs (AI-4 run_costs). */
export const runScope = new AsyncLocalStorage<{ run: string }>();

/** Steps whose effect leaves the run (network, or a durable record). Interrupted mid-step, they are never retried. */
const SIDE_EFFECTS = new Set(["http", "action", "case", "foreach", "parallel", "run_workflow"]); // foreach/parallel may contain any of them
type HttpReq = { method: string; url: string; headers: Record<string, string>; body?: unknown; timeoutMs: number; allowHosts?: readonly string[] };

/** True when a step AFTER this one puts an "unknown" from it in front of a person whatever else is true: a top-level case or
 *  approval whose `when` has `steps.<id>.output.json.verdict == 'unknown'` (either way round) as the whole condition or as
 *  an arm of its top-level `||`. A log, a nested step, or that test joined to another with `&&` or `!` does not count. */
function personSeesUnknown(steps: Step[], stepId: string): boolean {
  const path = ["steps", stepId, "output", "json", "verdict"].join(" . ");
  const text = (t: { k: string; v: string }[]) => t.map((k) => (k.k === "str" ? JSON.stringify(k.v) : k.v)).join(" ");
  const wanted = new Set([`${path} == "unknown"`, `"unknown" == ${path}`]);
  const at = steps.findIndex((x) => x.id === stepId);
  return at >= 0 && steps.slice(at + 1).some((x) => (x.type === "case" || x.type === "approval") && typeof x.when === "string" && orArms(x.when).some((arm) => wanted.has(text(arm))));
}

/** Words a model may send that dismiss an alert as "benign" does (server/ai/floor.ts re-reads the same ones). */
const DISMISSING: ReadonlySet<string> = new Set(["benign", ...DISMISSALS]);
/** The word as a person reads it: invisible format characters, outer space, case and a closing "." or "!" are not meaning. */
const plainWord = (v: string): string => {
  const s = v.replace(/\p{Cf}/gu, "").trim().toLowerCase();
  let end = s.length; // by hand: /[.!]+$/ rescans a long run of marks from every position when a letter follows it (100,000: 13 s)
  while (end > 0 && (s[end - 1] === "." || s[end - 1] === "!")) end--;
  return s.slice(0, end).trim();
};

/** What an undo releases: `key` is the action with every field that is not a list (exact), `lists` the members of each list
 *  field in field order. Two undos share a target when the keys are equal and each pair of lists has a member in common:
 *  hosts listed in another order, or one host out of a longer list, are the same hosts. */
function targetsOf(undo: string, inputJson: string): { key: string; lists: Set<string>[] } {
  const input = JSON.parse(inputJson) as unknown;
  const fields = input && typeof input === "object" && !Array.isArray(input) ? Object.entries(input as Record<string, unknown>) : [["", input] as [string, unknown]];
  fields.sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
  const lists = fields.filter(([, v]) => Array.isArray(v)).map(([, v]) => new Set((v as unknown[]).map((m) => canon(m))));
  return { key: canon([undo, fields.map(([k, v]) => (Array.isArray(v) ? [k] : [k, v]))]), lists };
}

/** In a dry run no reply arrives, so a URL part taken from one is empty for no fault of the workflow: this stands in,
 *  where the value came from a step or a variable. An empty or dot value taken from the event is refused there too. */
const NO_REPLY = "NOT-KNOWN-IN-A-DRY-RUN";
const fromRun = (path: string[]): boolean => path[0] === "steps" || path[0] === "vars";
/** In a dry run: the input fields that read a step or a variable and came out empty. Each gets `NO_REPLY` in place. */
function unfilled(raw: unknown, input: unknown): string[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !input || typeof input !== "object") return [];
  const got = input as Record<string, unknown>;
  const empty = Object.entries(raw).filter(([k, v]) => (got[k] === undefined || got[k] === null || got[k] === "") && someRead(v, fromRun)).map(([k]) => k);
  for (const k of empty) got[k] = NO_REPLY;
  return empty;
}

/** A pack's `accepted_when` over the reply and the input that asked for it. A rule that cannot be evaluated accepts nothing. */
function acceptedBy(rule: string, output: unknown, input: unknown): boolean {
  try { return evalExpr(rule, { scope: { output, input }, refs: new Set(), secretsOk: false }) === true; } catch (e) { if (e instanceof ExprError) return false; throw e; }
}

/** Words a verdict list may use to send an alert on to a person, tried after the floor's own word. "unknown" comes last: a
 *  gate written for any of these others would not match it. */
const ESCALATIONS = ["suspicious", "malicious", "true positive", "escalate", "needs review", "needs investigation", "investigate", "review", "unknown"];
/** Verdicts by which a model itself sends an alert on. */
const ALARMS = new Set(ESCALATIONS.filter((w) => w !== "unknown"));
/** The word from the step's own verdict list (spelled as the list spells it) that a dismissal is rewritten to, if any. */
function escalationWord(allowed: unknown[], target: string): string | undefined {
  const words = allowed.filter((v): v is string => typeof v === "string");
  const key = (v: string) => plainWord(v).replace(/[_-]+/g, " ");
  for (const want of [target, ...ESCALATIONS]) {
    const hit = words.find((v) => v === want) ?? words.find((v) => key(v) === want);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** A loop or a parallel step keeps its inner calls' outputs, not their records: the ones a pack did not confirm, or whose
 *  text was cut, are carried up into the outer step's record, or the step would read as a plain success sent as written.
 *  The first 20 of each kind, counted apart so cuts cannot crowd out an unconfirmed call (the audit names every
 *  unconfirmed one). A record past MAX_JSON is not kept at all, so a long call is carried without its text: 40 carried calls stay
 *  under it. */
type CallNote = { action?: unknown; pack_version?: unknown; pack_sha256?: unknown; confirmed?: unknown; clipped?: unknown };
const MAX_CARRIED = 4_000;
/** Which call, and what was marked on it. A cut call needs nothing else; an unconfirmed one keeps what was asked if short. */
function carried(x: CallNote): CallNote {
  if (x.confirmed === false && JSON.stringify(x).length <= MAX_CARRIED) return x;
  const { action, pack_version, pack_sha256, clipped, confirmed } = x;
  return { action, pack_version, pack_sha256, ...(clipped ? { clipped } : {}), ...(confirmed === false ? { confirmed } : {}) };
}
function noteCalls(into: unknown[], record: unknown): void {
  const r = record as (CallNote & { requests?: unknown }) | null | undefined;
  const unsure = (x: unknown) => (x as CallNote).confirmed === false;
  for (const x of [r, ...(Array.isArray(r?.requests) ? r.requests : [])] as (CallNote | null | undefined)[]) {
    if (!x || (x.confirmed !== false && !(Array.isArray(x.clipped) && x.clipped.length))) continue;
    if (into.filter((y) => unsure(y) === unsure(x)).length < 20) into.push(carried(x));
  }
}

/** What a loop or a parallel step that failed had noted on the calls it did send, kept beside the error it failed with.
 *  `partway` says the list is not the whole account: the calls that passed are not in it. */
const leftBehind = new WeakMap<object, { input: unknown; masks: string[] }>();
function noteFailedGroup(e: unknown, size: Record<string, unknown>, noted: unknown[], masks: string[]): void {
  if (noted.length && typeof e === "object" && e) leftBehind.set(e, { input: { ...size, partway: true, requests: noted }, masks });
}

/** A loop is asked about again only while nothing of it has gone out: an approval runs the step from
 *  the start, so asking once calls have been made would send them a second time. */
const changedMidway = () => new Error("changed_midway: a request changed after it was approved, after some of this step's calls had gone out. Nothing more is sent, and it is not asked again: approving would run the step from the start and send those calls twice. Check in the other system what was sent.");

/** What stands in for a record too large to keep: its size, and what was marked on its calls. */
function tooLarge(json: string): string {
  const requests: unknown[] = [];
  let partway = false;
  try { const r = JSON.parse(json) as { partway?: unknown } | null; partway = r?.partway === true; noteCalls(requests, r); } catch { /* not readable once masked: the size is all that is left */ }
  return JSON.stringify({ truncated: true, bytes: json.length, ...(partway ? { partway } : {}), ...(requests.length ? { requests } : {}) });
}

/** An agent's record past MAX_JSON, made to fit by leaving out what a person does not read: first the model's raw replies
 *  (only replay uses them), then the end of each lookup answer. Otherwise nothing would be kept, and the approval for what
 *  the agent proposed would give no reason. Takes the ALREADY MASKED text, so a cut cannot split a secret past masking.
 *  Anything else, and a record that still does not fit, comes back as given. */
function fitAgentRecord(masked: string): string {
  let r: { transcript?: unknown[]; observations?: { result?: unknown }[]; record_cut?: string };
  try { r = JSON.parse(masked) as typeof r; } catch { return masked; }
  if (!Array.isArray(r?.transcript) || !Array.isArray(r.observations)) return masked;
  r.transcript = [];
  r.record_cut = "too large to keep whole: the model's raw replies were left out, so this step cannot be replayed";
  const fitted = JSON.stringify(r);
  if (fitted.length <= MAX_JSON) return fitted;
  for (const o of r.observations) if (typeof o.result === "string" && o.result.length > 1000) o.result = `${o.result.slice(0, 1000).toWellFormed()}... [cut]`;
  r.record_cut += "; each lookup answer is cut to 1000 characters";
  return JSON.stringify(r);
}

const HIGH_RATINGS = new Set(["high", "critical"]);
/** What a model's reply answered a triage with: its verdict, or with no verdict its severity. Undefined: not a triage. */
function triageAnswer(json: unknown): { said: unknown; alarms: Set<string> } | undefined {
  if (!json || typeof json !== "object") return undefined;
  const o = json as { verdict?: unknown; severity?: unknown };
  if (Object.hasOwn(o, "verdict")) return { said: o.verdict, alarms: ALARMS };
  return Object.hasOwn(o, "severity") ? { said: o.severity, alarms: HIGH_RATINGS } : undefined;
}
/** A triage that failed while the run goes on raised no alarm. Inside `foreach` / `parallel` this is noted whether or not
 *  the inner step itself carries on: the step holding it may. A run that stops is never read for this. */
function noteFailedTriage(s: Step, wf: Workflow, ctx: RunCtx): void {
  if (s.type === "agent" || (s.type === "ai" && (asksVerdict(s) || readsRating(wf, s.id)))) ctx.unseen ??= s.id;
}
/** True when what this step answered decides something: its verdict or severity is read anywhere (a case's severity), or
 *  anything it said, under any name, is read by a condition or copied by a `set` step a later condition can use. A reply
 *  that is only written into a message decides nothing. */
function readsRating(wf: Workflow, id: string): boolean {
  /** A read of this step's reply: its output or anything under it, or the whole step or step map, which hold it. */
  const reply = (p: string[]): boolean => p[0] === "steps" && (p.length === 1 || (p[1] === id && (p.length === 2 || p[2] === "output")));
  if (someRead(wf.steps, (p) => p.length > 4 && reply(p) && p[3] === "json" && (p[4] === "verdict" || p[4] === "severity"))) return true;
  const decides = (s: Step): boolean => (typeof s.when === "string" && pathsIn(s.when).some(reply)) || (s.type === "set" && someRead(s, reply)) ||
    (s.type === "parallel" && (s.branches as Step[]).some(decides)) || (s.type === "foreach" && (decides(s.do as Step) || someRead(s.items, reply)));
  return wf.steps.some(decides);
}
/** True when any condition (`when`) or {{ template }} anywhere inside `v` reads a path that passes `hit`. */
function someRead(v: unknown, hit: (path: string[]) => boolean, key?: string): boolean {
  if (typeof v === "string") return (key === "when" ? [v] : templatesIn(v)).some((e) => pathsIn(e).some(hit));
  if (Array.isArray(v)) return v.some((x) => someRead(x, hit));
  return !!v && typeof v === "object" && Object.entries(v).some(([k, x]) => someRead(x, hit, k));
}
/** True when an `ai` step says it wants a verdict or a severity. */
function asksVerdict(s: Step): boolean {
  const o = s as { expect_keys?: unknown; output_schema?: { properties?: { verdict?: unknown } } };
  const props = o.output_schema?.properties as { verdict?: unknown; severity?: unknown } | undefined;
  return (Array.isArray(o.expect_keys) && (o.expect_keys.includes("verdict") || o.expect_keys.includes("severity"))) || props?.verdict !== undefined || props?.severity !== undefined;
}

/** A pack action's input. In a field the pack says is a chat message, what a {{ }} puts there is escaped. An input
 *  that is one template as a whole has no text of the author's to keep, so those fields are escaped whole. */
function actionInput(raw: unknown, base: Ctx, chat: Record<string, EscapeFormat> | undefined): unknown {
  if (!chat) return resolve(raw, base);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return escapeFields(resolve(raw, base), chat);
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, resolve(v, Object.hasOwn(chat, k) ? { ...base, escape: chat[k] } : base, 1)]));
}

/** The error of a run that went on past a `fail_at_end` step. */
const endedFailed = (failures: string[]): string => `${failures.join("; ")} (fail_at_end: the steps after it still ran)`;

/** Whether the run goes on when this step fails. Never past an approval, whatever the stored workflow says: the sender can
 *  make one fail to be prepared, and the steps behind it would then run with nobody asked. */
const carriesOn = (s: Step): boolean => !!s.continue_on_error && s.type !== "approval";

/** A later failure that stops the run must not drop the earlier ones it went past. */
const afterEarlier = (failures: string[] | undefined, error: string): string => failures?.length ? `${failures.join("; ")}; then ${error}` : error;

/** A title that resolved to nothing (a missing field, a blank, an object) is replaced by the event's own title: a queue never reads "undefined". */
function caseTitle(v: unknown, ev: EventScope): string {
  const t = v === undefined || v === null || typeof v === "object" ? "" : String(v);
  return (t.trim() ? t : titleOf(ev.body, `Event ${ev.id}`)).slice(0, 200);
}

export class Engine {
  d: EngineDeps;
  pending = new Set<Promise<void>>();
  queue: string[] = [];
  queued = new Map<string, number>(); // run -> when it joined the queue; insertion order is queue order
  active = 0;
  /** Secret values resolved by the step executing in each run, so a step that fails after resolving one is masked too. */
  inflight = new Map<string, string[]>();
  /** Last breaker trip per workflow (audit once per window; after a restart the next trip is audited again). */
  private tripped = new Map<string, number>();
  /** PAR-9 capability tokens a run minted (ask links): masked by VALUE in every record of that run, whatever the encoding. */
  private caps = new Map<string, string[]>();
  private lastAutoHunt = -Infinity;
  private bindKey: Buffer;
  private capKey: Buffer;
  constructor(d: EngineDeps) { this.d = d; this.bindKey = d.bindingKey ?? randomBytes(32); this.capKey = d.capKey ?? randomBytes(32); }

  /** The run's capability tokens, opened (memory only). Legacy plain entries (before sealing) are returned as they are. */
  capabilities(runId: string, ctx?: RunCtx): string[] {
    const c = ctx ?? (JSON.parse(((this.d.db.prepare("SELECT ctx_json FROM runs WHERE id=?").get(runId) as { ctx_json?: string } | undefined)?.ctx_json) ?? "{}") as RunCtx);
    return (c.caps ?? []).map((x) => (typeof x === "string" ? x : openSealed(this.capKey, x.sealed, `santo.cap/1|${runId}|${x.task}`)));
  }
  /** steps as a step may READ them: placeholders opened. Never persisted. */
  private stepsView(runId: string, ctx: RunCtx): RunCtx["steps"] {
    if (!ctx.caps?.length) return ctx.steps;
    const plain = this.caps.get(runId) ?? this.capabilities(runId, ctx);
    const sub = (v: unknown): unknown => (typeof v === "string" ? v.replace(CAP_RE, (_m, i: string) => plain[Number(i)] ?? "") : Array.isArray(v) ? v.map(sub) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)])) : v);
    return sub(ctx.steps) as RunCtx["steps"];
  }
  private eventText = new WeakMap<object, string>();
  /** ctx as persisted: any plaintext capability that reached a step output or a var goes back to its placeholder. */
  private ctxJson(runId: string, ctx: RunCtx): string {
    // The event does not change while a run holds it, and it can be megabytes: it is turned into text once, not at every
    // save. It stays first, where every ctx is built with it, so the saved text is what JSON.stringify(ctx) would give.
    const { event, ...rest } = ctx;
    let ev = this.eventText.get(event);
    if (ev === undefined) this.eventText.set(event, (ev = JSON.stringify(event)));
    let j = `{"event":${ev},${JSON.stringify(rest).slice(1)}`;
    (this.caps.get(runId) ?? []).forEach((tok, i) => { if (tok.length >= 16) j = j.split(tok).join(CAP_REF(i)); });
    return j;
  }
  now() { return (this.d.now ?? Date.now)(); }
  /** CORE-8: OAuth2 client-credentials tokens, per credential, in memory only (never persisted, never recorded unmasked). */
  tokens = new TokenCache(() => this.now());
  async idle() { while (this.pending.size) await Promise.allSettled([...this.pending]); }
  /** Runs waiting for a slot plus runs executing. */
  backlog() { return this.queue.length + this.active; }
  /** How long the run at the head of the queue has waited for a place, in ms; null when nothing is queued. Counted from
   *  when it joined this queue, so a long approval wait before that, or time before a restart, is not in it. */
  oldestQueuedMs(): number | null {
    const first = this.queued.values().next();
    return first.done ? null : Math.max(0, this.now() - first.value);
  }
  /** True when new work should be refused (ingress answers 429 with retry-after). */
  saturated() { return this.queue.length >= (this.d.maxBacklog ?? 1000); }

  /**
   * Boot recovery. `queued` runs and `running` runs resume from their last checkpoint (the cursor is saved after every
   * step); `waiting_approval` runs are untouched. A run that died INSIDE a side-effecting step is failed, not retried:
   * the request may or may not have reached the target, and at-most-once is the safe default for security actions.
   */
  recover(): { resumed: string[]; interrupted: string[] } {
    const rows = this.d.db.prepare("SELECT id,status,cursor FROM runs WHERE status IN ('queued','running') ORDER BY created_at").all() as { id: string; status: string; cursor: number }[];
    const out = { resumed: [] as string[], interrupted: [] as string[] };
    for (const r of rows) {
      const st = this.d.db.prepare("SELECT step_id,type,status FROM run_steps WHERE run_id=? AND idx=?").get(r.id, r.cursor) as { step_id: string; type: string; status: string } | undefined;
      if (r.status === "running" && st?.status === "running" && SIDE_EFFECTS.has(st.type)) {
        const msg = `interrupted: the process stopped during ${st.type} step "${st.step_id}"; it may or may not have taken effect, so it is not retried (at-most-once)`;
        this.d.db.prepare("UPDATE run_steps SET status='interrupted', error=?, finished_at=? WHERE run_id=? AND idx=?").run(msg, this.now(), r.id, r.cursor);
        this.d.db.prepare("UPDATE runs SET status='failed', error=?, finished_at=? WHERE id=?").run(`${st.step_id}: ${msg}`, this.now(), r.id);
        this.d.audit.append("engine", "run.interrupted", { run: r.id, cursor: r.cursor, step: st.step_id, type: st.type });
        this.lastCheckStored(r.id);
        this.deadLetter(r.id, msg);
        out.interrupted.push(r.id);
        continue;
      }
      this.d.db.prepare("UPDATE runs SET status='queued' WHERE id=?").run(r.id);
      this.d.audit.append("engine", "run.recovered", { run: r.id, cursor: r.cursor, was: r.status });
      out.resumed.push(r.id);
      this.schedule(r.id);
    }
    return out;
  }

  /** Create runs for every enabled workflow whose trigger matches. Returns the run ids (execution continues async). */
  onEvent(ev: EventScope, triggeredBy?: string): string[] {
    const wfs = this.d.db.prepare("SELECT id,json,version,updated_by FROM workflows WHERE enabled=1").all() as WfRow[];
    const ids: string[] = [];
    for (const r of wfs) {
      const wf = JSON.parse(r.json) as Workflow;
      if (wf.trigger.hook !== "*" && wf.trigger.hook !== ev.hook) continue;
      try {
        if (wf.trigger.when && !evalExpr(wf.trigger.when, { scope: { event: ev }, refs: new Set(), secretsOk: false })) continue;
      } catch (e) {
        this.d.audit.append("engine", "trigger_error", { workflow: wf.id, event: ev.id, error: (e as Error).message });
        continue;
      }
      if (this.overLimit(wf, ev)) continue;
      ids.push(this.startRun(r, ev, triggeredBy));
    }
    return ids;
  }

  private throttleNoted = new Map<string, number>();
  /**
   * Blast-radius guard: `limits.max_runs_per_minute` caps how many runs a workflow starts in any 60 s. Over the cap the event
   * starts nothing (it stays stored, replayable); `on_limit: "pause"` also disables the workflow until a human re-enables it.
   */
  private overLimit(wf: Workflow, ev: EventScope): boolean {
    const lim = wf.limits;
    if (!lim?.max_runs_per_minute) return false;
    const t = this.now();
    const n = (this.d.db.prepare("SELECT COUNT(*) n FROM runs WHERE workflow_id=? AND created_at > ?").get(wf.id, t - 60_000) as { n: number }).n;
    if (n < lim.max_runs_per_minute) return false;
    if (lim.on_limit === "pause") {
      this.d.db.prepare("UPDATE workflows SET enabled=0 WHERE id=?").run(wf.id);
      this.d.audit.append("engine", "workflow.auto_paused", { workflow: wf.id, event: ev.id, runs_last_minute: n, limit: lim.max_runs_per_minute });
    } else if ((this.throttleNoted.get(wf.id) ?? 0) <= t - 60_000) {
      this.throttleNoted.set(wf.id, t); // one audit row per workflow per minute, not one per dropped event
      this.d.audit.append("engine", "workflow.throttled", { workflow: wf.id, event: ev.id, runs_last_minute: n, limit: lim.max_runs_per_minute });
    }
    return true;
  }

  /** Queue a run of one stored workflow row for an event. The run keeps the workflow JSON it started with. */
  startRun(r: WfRow, ev: EventScope, triggeredBy?: string): string {
    const runId = id("run");
    const ctx: RunCtx = { event: ev, steps: {}, vars: {}, taint: {}, approvals: [] };
    // Editing a workflow never changes a run that is paused or queued.
    this.tx(() => {
      this.d.db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,cursor,ctx_json,created_at,wf_json,triggered_by,workflow_author) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .run(runId, r.id, r.version, ev.id, "queued", 0, JSON.stringify(ctx), this.now(), r.json, triggeredBy ?? null, r.updated_by ?? null);
      this.d.audit.append("engine", "run.queued", { run: runId, workflow: r.id, version: r.version, event: ev.id });
    });
    this.schedule(runId);
    return runId;
  }

  /** Queue a run (FIFO). At most `maxConcurrent` execute at once; the rest wait in order. */
  schedule(runId: string) {
    // A run scheduled BY an elevated (break-glass) request stays attributed as elevated; nothing else inherits it.
    if (auditScope.getStore()?.elevated) this.d.db.prepare("UPDATE runs SET elevated=1 WHERE id=?").run(runId);
    if (this.queued.has(runId)) return;
    this.queued.set(runId, this.now());
    this.queue.push(runId);
    this.pump();
  }

  private isElevated(runId: string): boolean { return (this.d.db.prepare("SELECT elevated FROM runs WHERE id=?").get(runId) as { elevated?: number } | undefined)?.elevated === 1; }

  private wake = () => this.pump();
  private halted = false;
  private cut = new Set<string>(); // runs that were refused a send because of halt()
  /** Start nothing more and begin no further send: queued runs stay queued, and a run under way stops once its current step
   *  ends, or at the next HTTP request, pack call or model call that step would make. A model call already begun is the
   *  provider's and is not taken back; the router is told (`stopped`) and tries no further route. A step stopped so is left marked as under way, so recover() at a later
   *  start calls it interrupted and does not send it again. For an app that must no longer act (a removed tenant). */
  halt() { this.halted = true; }

  private pump() {
    const max = Math.max(1, this.d.maxConcurrent ?? 8);
    while (!this.halted && this.active < max && this.queue.length) {
      const gate = this.d.runGate;
      if (gate && !gate.take(this.wake)) break;
      const runId = this.queue.shift()!;
      this.queued.delete(runId);
      this.active++;
      const p: Promise<void> = new Promise<void>((res) => setImmediate(res)).then(() => auditScope.run({ elevated: this.isElevated(runId) }, () => runScope.run({ run: runId }, () => this.execute(runId)))).catch((e) => {
        const ended = this.d.db.prepare("UPDATE runs SET status='failed', error=?, finished_at=? WHERE id=? AND status NOT IN ('succeeded','rejected')").run(`internal: ${(e as Error).message}`, this.now(), runId);
        if (ended.changes) this.lastCheckStored(runId);
        this.deadLetter(runId, `internal: ${(e as Error).message}`);
      }).finally(() => { this.active--; this.pending.delete(p); gate?.release(); this.pump(); });
      this.pending.add(p);
    }
  }

  private tx(fn: () => void) {
    this.d.db.exec("BEGIN IMMEDIATE");
    try { fn(); this.d.db.exec("COMMIT"); } catch (e) { this.d.db.exec("ROLLBACK"); throw e; }
  }

  private checkpoint(runId: string, cursor: number, ctx: RunCtx) {
    this.d.db.prepare("UPDATE runs SET cursor=?, ctx_json=? WHERE id=?").run(cursor, this.ctxJson(runId, ctx), runId);
  }

  private workflowOf(run: Row): Workflow {
    const j = (run.wf_json as string | null) ?? (this.d.db.prepare("SELECT json FROM workflows WHERE id=?").get(run.workflow_id as string) as { json: string }).json;
    return JSON.parse(j) as Workflow;
  }

  private setRun(runId: string, status: string, cursor: number, ctx: RunCtx, error?: string) {
    const fin = status === "succeeded" || status === "failed" || status === "rejected";
    this.d.db.prepare("UPDATE runs SET status=?, cursor=?, ctx_json=?, error=?, finished_at=COALESCE(?, finished_at) WHERE id=?")
      .run(status, cursor, this.ctxJson(runId, ctx), error ?? null, fin ? this.now() : null, runId);
    if (fin || status === "waiting_approval" || status === "waiting_timer") this.d.audit.append("engine", `run.${status}`, { run: runId, cursor, error });
    if (status === "failed") this.deadLetter(runId, error ?? "failed");
    if (fin) this.caps.delete(runId);
  }

  /** Every failed run lands in the dead-letter queue, from which an operator can requeue it (a fresh run, same event, same workflow snapshot). */
  private deadLetter(runId: string, error: string) {
    const r = this.d.db.prepare("INSERT OR IGNORE INTO dead_letters(run_id,error,created_at) VALUES(?,?,?)").run(runId, error.slice(0, 2000), this.now());
    if (!r.changes) return;
    this.d.audit.append("engine", "run.dead_lettered", { run: runId });
    this.d.cases?.runFailed(runId, error);
  }

  deadLetters(limit = 100): { run_id: string; workflow_id: string; event_id: string; error: string; created_at: number; requeued_run: string | null }[] {
    return this.d.db.prepare("SELECT d.run_id, r.workflow_id, r.event_id, d.error, d.created_at, d.requeued_run FROM dead_letters d JOIN runs r ON r.id=d.run_id ORDER BY d.created_at DESC LIMIT ?").all(limit) as never;
  }

  /** Requeue a dead-lettered run as a NEW run (the old one stays failed, for the record). Once per dead letter. */
  requeue(runId: string, by: string): { ok: boolean; run?: string; error?: string } {
    const d = this.d.db.prepare("SELECT requeued_run FROM dead_letters WHERE run_id=?").get(runId) as { requeued_run: string | null } | undefined;
    if (!d) return { ok: false, error: "not in the dead-letter queue" };
    if (d.requeued_run) return { ok: false, error: `already requeued as ${d.requeued_run}` };
    const old = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(runId) as Row;
    const ev = (JSON.parse(old.ctx_json as string) as RunCtx).event;
    const nid = id("run");
    const ctx: RunCtx = { event: ev, steps: {}, vars: {}, taint: {}, approvals: [] };
    this.d.db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,cursor,ctx_json,created_at,wf_json,triggered_by,workflow_author) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run(nid, old.workflow_id as string, old.workflow_version as number, old.event_id as string, "queued", 0, JSON.stringify(ctx), this.now(), (old.wf_json as string | null) ?? null, by, (old.workflow_author as string | null) ?? null);
    this.d.db.prepare("UPDATE dead_letters SET requeued_run=? WHERE run_id=?").run(nid, runId);
    this.d.audit.append(`human:${by.replace(/[|\x00-\x1f\x7f]/g, "_").slice(0, 60) || "operator"}`, "run.requeued", { from: runId, run: nid });
    this.schedule(nid);
    return { ok: true, run: nid };
  }

  /** A person records that they looked in the other system after this run. It re-runs and changes nothing; it only lets
   *  warnings about this run be put away, so the route takes it from a person's own session. Once, and only on a finished
   *  run, so that no later call is covered in advance and the first name stays. The note is kept in the audit row. */
  markChecked(runId: string, by: string, note = ""): { ok: true; checked_by: string; checked_at: number } | { ok: false; error: "not_found" | "not_finished" | "already_checked" } {
    const run = this.d.db.prepare("SELECT status, checked_at FROM runs WHERE id=?").get(runId) as { status: string; checked_at: number | null } | undefined;
    if (!run) return { ok: false, error: "not_found" };
    if (run.status !== "succeeded" && run.status !== "failed" && run.status !== "rejected") return { ok: false, error: "not_finished" };
    if (run.checked_at !== null) return { ok: false, error: "already_checked" };
    const at = this.now();
    this.tx(() => {
      this.d.db.prepare("UPDATE runs SET checked_by=?, checked_at=? WHERE id=?").run(by, at, runId);
      this.d.audit.append(`human:${by.replace(/[|\x00-\x1f\x7f]/g, "_").slice(0, 60) || "operator"}`, "run.checked", { run: runId, note: maskTaskLinks(note).slice(0, 500).toWellFormed() });
    });
    return { ok: true, checked_by: by, checked_at: at };
  }

  /** Resume runs whose wait timer is due. Called on an interval by the app (and by tests with an injected clock). */
  tick(): string[] {
    // Approval timeouts: an unanswered approval past its deadline is REJECTED (never auto-approved), attributed to the system.
    for (const a of this.d.db.prepare("SELECT id FROM approvals WHERE status='pending' AND expires_at IS NOT NULL AND expires_at <= ?").all(this.now()) as { id: string }[]) {
      const r = this.decide(a.id, "rejected", "system-timeout", "no decision before the approval's timeout_s");
      if (r.ok) this.d.audit.append("engine", "approval.expired", { approval: a.id });
    }
    for (const t of this.d.tasks?.claimDueReminders() ?? []) { const p: Promise<void> = this.sendReminder(t).finally(() => this.pending.delete(p)); this.pending.add(p); }
    const due = this.d.db.prepare("SELECT id, cursor, ctx_json, wf_json, workflow_id FROM runs WHERE status='waiting_timer' AND wake_at <= ? ORDER BY wake_at").all(this.now()) as Row[];
    for (const r of due) {
      const ctx = JSON.parse(r.ctx_json as string) as RunCtx;
      const idx = r.cursor as number;
      const s = this.workflowOf(r).steps[idx]!;
      // A wait on an end-user task wakes at the task's expiry: nobody answered.
      const out = s.task !== undefined ? { answered: false, expired: true } : { woke_at: this.now() };
      ctx.steps[s.id] = { status: "succeeded", output: out };
      this.tx(() => {
        this.d.db.prepare("UPDATE run_steps SET status='succeeded', output_json=?, finished_at=? WHERE run_id=? AND idx=?").run(JSON.stringify(out), this.now(), r.id as string, idx);
        this.d.db.prepare("UPDATE runs SET status='queued', cursor=?, ctx_json=?, wake_at=NULL WHERE id=?").run(idx + 1, JSON.stringify(ctx), r.id as string);
        this.d.audit.append("engine", "run.woke", { run: r.id, step: s.id });
      });
      this.schedule(r.id as string);
    }
    return due.map((r) => r.id as string);
  }

  private recordStep(runId: string, idx: number, s: Step, status: string, input: unknown, output: unknown, errorRaw: string | undefined, t0: number, stepMasks: string[]) {
    // Every secret value this step touched (passed in, plus any resolved before a failure) is masked in every encoding.
    const masks = [...stepMasks, ...(this.inflight.get(runId) ?? []), ...(this.caps.get(runId) ?? [])];
    this.inflight.delete(runId);
    const mask = (v: unknown) => {
      let j = maskTaskLinks(maskText(JSON.stringify(v ?? null), masks));
      if (j.length > MAX_JSON && s.type === "agent") j = fitAgentRecord(j);
      return j.length > MAX_JSON ? tooLarge(j) : j;
    };
    const error = errorRaw === undefined ? undefined : maskTaskLinks(maskText(errorRaw, masks));
    this.d.db.prepare("INSERT OR REPLACE INTO run_steps(run_id,idx,step_id,type,status,input_json,output_json,error,started_at,finished_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(runId, idx, s.id, s.type, status, mask(input), mask(output), error ?? null, t0, this.now());
    this.d.audit.append("engine", "step", { run: runId, idx, step: s.id, type: s.type, status, error });
  }

  async execute(runId: string): Promise<void> {
    const run = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(runId) as Row | undefined;
    if (!run || (run.status !== "queued" && run.status !== "running")) return;
    const wf = this.workflowOf(run);
    const ctx = JSON.parse(run.ctx_json as string) as RunCtx;
    if (ctx.caps?.length) this.caps.set(runId, this.capabilities(runId, ctx));
    const started = (run.started_at as number | null) ?? this.now();
    const slice = this.now(); // the deadline bounds ACTIVE execution; time parked in an approval or a wait does not count
    this.d.db.prepare("UPDATE runs SET status='running', started_at=COALESCE(started_at, ?) WHERE id=?").run(started, runId);

    for (let idx = run.cursor as number; idx < wf.steps.length; idx++) {
      if (this.halted) return;
      const s = wf.steps[idx]!;
      if (this.now() - slice > RUN_DEADLINE_MS) { this.lastCheck(wf, runId, ctx); this.setRun(runId, "failed", idx, ctx, afterEarlier(ctx.failures, "run deadline exceeded")); return; }
      const t0 = this.now();
      const refs = new Set<string>();
      const base: Ctx = { scope: { event: ctx.event, steps: this.stepsView(runId, ctx), vars: ctx.vars }, refs, secretsOk: false };
      try {
        if (s.when && !evalExpr(s.when, base)) { ctx.steps[s.id] = { status: "skipped" }; this.propagateTaint(s, refs, ctx); this.tx(() => { this.recordStep(runId, idx, s, "skipped", null, null, undefined, t0, []); this.checkpoint(runId, idx + 1, ctx); }); continue; }
        await this.precheckGroup(s, idx, ctx, runId, wf); // approval binding for loops and branches
        // Durable marker before a side effect: if the process dies now, recovery knows that step was in flight (at-most-once).
        if (SIDE_EFFECTS.has(s.type)) this.d.db.prepare("INSERT OR REPLACE INTO run_steps(run_id,idx,step_id,type,status,started_at) VALUES(?,?,?,?,?,?)").run(runId, idx, s.id, s.type, "running", t0);
        const r = await this.runStep(s, idx, ctx, base, refs, runId, wf);
        if (this.cut.has(runId)) return;
        if (r.wait) {
          const ap = r.input as { approval_id: string; message: string };
          const preview = await this.previewFrom(wf, idx + 1, ctx, runId, idx);
          const why = this.rationaleFor(wf, runId, idx, preview);
          if (why.length) preview.rationale = why;
          this.tx(() => {
            const exp = typeof s.timeout_s === "number" ? this.now() + s.timeout_s * 1000 : null;
            this.d.db.prepare("INSERT INTO approvals(id,run_id,step_idx,message,status,requested_at,expires_at,preview_json,kind) VALUES(?,?,?,?,?,?,?,?,?)").run(ap.approval_id, runId, idx, ap.message, "pending", this.now(), exp, maskText(JSON.stringify(preview), this.caps.get(runId) ?? []), "step");
            this.d.audit.append("engine", "approval.requested", { approval: ap.approval_id, run: runId, step: s.id });
            this.recordStep(runId, idx, s, "waiting_approval", r.input, null, undefined, t0, r.masks); this.setRun(runId, "waiting_approval", idx, ctx);
          });
          return;
        }
        if (r.wakeAt !== undefined) {
          let resumed = false;
          // Durable timer: the run parks with wake_at; tick() resumes it (after a restart too). The step completes on wake.
          this.tx(() => {
            this.recordStep(runId, idx, s, "waiting_timer", r.input, null, undefined, t0, []);
            this.d.db.prepare("UPDATE runs SET wake_at=? WHERE id=?").run(r.wakeAt!, runId);
            this.setRun(runId, "waiting_timer", idx, ctx);
            // An answer that landed while this step was being decided must not sleep until the task expires.
            if (s.task !== undefined && this.resumeAnswered(String((r.input as { task: string }).task), runId)) resumed = true;
          });
          if (resumed) this.schedule(runId);
          return;
        }
        ctx.steps[s.id] = { status: "succeeded", output: r.output };
        // Any step whose inputs read tainted data produces tainted output (log message, case title, action response...).
        // It keeps the ORIGINAL taint index: an approval after the AI step covers everything derived from it.
        this.propagateTaint(s, refs, ctx);
        // One transaction: a crash can never leave a step recorded as done with the cursor still pointing at it.
        this.tx(() => { this.recordStep(runId, idx, s, "succeeded", r.input, r.output, undefined, t0, r.masks); this.checkpoint(runId, idx + 1, ctx); });
      } catch (e) {
        if (this.cut.has(runId)) return;
        if (e instanceof RebindNeeded) {
          const aid = id("apr");
          const rest = await this.previewFrom(wf, idx + 1, ctx, runId, idx);
          const preview: Preview = { ...rest, items: [...e.items, ...rest.items] };
          this.tx(() => {
            // It has the same time to be answered as the approval it replaces, from now: a timed approval stays timed.
            const was = ctx.bound && this.d.db.prepare("SELECT requested_at, expires_at FROM approvals WHERE id=?").get(ctx.bound.approval) as { requested_at: number; expires_at: number | null } | undefined;
            const exp = was && was.expires_at !== null ? this.now() + (was.expires_at - was.requested_at) : null;
            this.d.db.prepare("INSERT INTO approvals(id,run_id,step_idx,message,status,requested_at,expires_at,preview_json,kind) VALUES(?,?,?,?,?,?,?,?,?)").run(aid, runId, idx, `The request of step "${s.id}" changed after it was approved. Review the new request before it is sent.`, "pending", this.now(), exp, maskText(JSON.stringify(preview), this.caps.get(runId) ?? []), "rebind");
            this.d.audit.append("engine", "approval.rebind_requested", { approval: aid, run: runId, step: s.id, previous: ctx.bound?.approval });
            this.recordStep(runId, idx, s, "waiting_approval", { rebind: e.items }, null, undefined, t0, []);
            this.setRun(runId, "waiting_approval", idx, ctx);
          });
          return;
        }
        const msg = maskText(e instanceof ExprError ? `expression: ${e.message}` : (e as Error).message, this.inflight.get(runId) ?? []); // the run error is stored and audited too
        // What may be known later about the failure: that it failed, and the HTTP status when there was one, so "404: no
        // record" can be told from a rejected key or a rate limit. Never the message or the response body.
        const failed = carriesOn(s) ? { failed: true, ...(e instanceof HttpStatusError ? { status: e.status } : {}) } : null;
        ctx.steps[s.id] = failed ? { status: "failed", output: failed } : { status: "failed" };
        this.propagateTaint(s, refs, ctx); // a failure that depends on AI output is itself AI-influenced
        // A triage that failed and let the run go on raised no alarm either: a gate on its verdict is simply never true.
        if (s.continue_on_error) noteFailedTriage(s, wf, ctx);
        if (s.continue_on_error && s.fail_at_end === true) (ctx.failures ??= []).push(`${s.id}: ${msg}`.slice(0, 300));
        const left = typeof e === "object" && e ? leftBehind.get(e) : undefined;
        // Before the run is marked failed, so a case opened here also gets the note that the run did not finish.
        if (!carriesOn(s)) { noteFailedTriage(s, wf, ctx); this.lastCheck(wf, runId, ctx); this.tx(() => { this.recordStep(runId, idx, s, "failed", left?.input ?? null, null, msg, t0, left?.masks ?? []); this.setRun(runId, "failed", idx, ctx, afterEarlier(ctx.failures, `${s.id}: ${msg}`)); }); return; }
        this.tx(() => { this.recordStep(runId, idx, s, "failed", left?.input ?? null, failed, msg, t0, left?.masks ?? []); this.checkpoint(runId, idx + 1, ctx); });
      }
    }
    this.lastCheck(wf, runId, ctx);
    if (ctx.failures?.length) { this.setRun(runId, "failed", wf.steps.length, ctx, endedFailed(ctx.failures)); return; }
    this.setRun(runId, "succeeded", wf.steps.length, ctx);
  }

  /** Run as a real run ends, succeeded or failed: did a triage leave a recognised attack in front of nobody? */
  private lastCheck(wf: Workflow, runId: string, ctx: RunCtx): void {
    const triage = ctx.unseen ?? ctx.alarmed?.step;
    if (triage !== undefined && !ctx.dry) this.showUnseen(wf, runId, ctx, triage, ctx.unseen === undefined ? ctx.alarmed : undefined);
  }

  /** The last check for a run ended from outside its own loop, from what was last saved of it. Nothing is saved about the
   *  step it was cut short in (a group saves only when all of it is done), so a triage in that step, or inside it, counts
   *  as unanswered whatever it may have said. Never throws: it runs while a failure is already being recorded. */
  private lastCheckStored(runId: string): void {
    try {
      const run = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(runId) as Row;
      const wf = this.workflowOf(run), ctx = JSON.parse(run.ctx_json as string) as RunCtx;
      const cut = wf.steps[run.cursor as number];
      if (cut) for (const s of cut.type === "parallel" ? (cut.branches as Step[]) : cut.type === "foreach" ? [{ ...(cut.do as Step), id: cut.id }] : [cut]) noteFailedTriage(s, wf, ctx);
      this.lastCheck(wf, runId, ctx);
    } catch (e) { this.d.audit.append("engine", "ai.last_check_failed", { run: runId, error: (e as Error).message.slice(0, 200) }); }
  }

  /** What the rules made of an event's body, kept from the floor for the last check: on a large event one reading takes
   *  seconds on the loop ingress shares. It is the rules' own verdict, severity and rule names, which no reply changes,
   *  and a run never edits its event. A run resumed from the store has a new object and is read again. */
  private rulesRead = new WeakMap<object, Pick<TriageFloor, "verdict" | "severity" | "rules">>();

  private lastChange(): { irreversible: number; compensations: number } {
    return this.d.db.prepare("SELECT (SELECT COALESCE(MAX(seq),0) FROM irreversible) AS irreversible, (SELECT COALESCE(MAX(seq),0) FROM compensations) AS compensations").get() as never;
  }

  /** The model raised the alarm and the run then acted on it: it made a change, sent a question or ran another playbook.
   *  Only what came after the alarm counts. A request that is not a read made before it (a POST lookup) answers nothing. */
  private actedOn(wf: Workflow, runId: string, at: NonNullable<RunCtx["alarmed"]>): boolean {
    if (this.d.db.prepare("SELECT 1 FROM irreversible WHERE run_id=? AND seq>? UNION ALL SELECT 1 FROM compensations WHERE run_id=? AND seq>? LIMIT 1").get(runId, at.irreversible, runId, at.compensations)) return true;
    // The alarm may have come from a parallel branch: "later" then starts after the step that holds it.
    const holder = wf.steps.findIndex((x) => x.id === at.step || (Array.isArray(x.branches) && (x.branches as Step[]).some((b) => b.id === at.step)));
    const later = new Set(wf.steps.slice(holder + 1).map((x) => x.id));
    return this.d.db.prepare("SELECT step_id FROM run_steps WHERE run_id=? AND type IN ('ask','run_workflow') AND status='succeeded'").all(runId).some((r) => later.has((r as { step_id: string }).step_id));
  }

  /**
   * The last word of the floor, and the one that does not depend on what the model called the alert or how the workflow's
   * gates are written: rules read an attack, the model did not escalate, and the run is ending with no case and no approval.
   * Rewriting a verdict word cannot cover an author's own vocabulary ("close", "fp", "noise"); this does. It only ever
   * adds a case, and only where the run put nothing in front of anyone. Repeats join the open one.
   */
  private showUnseen(wf: Workflow, runId: string, ctx: RunCtx, step: string, alarmed: RunCtx["alarmed"]): void {
    const shown = this.d.db.prepare("SELECT 1 FROM cases WHERE run_id=? UNION ALL SELECT 1 FROM approvals WHERE run_id=? UNION ALL SELECT 1 FROM run_steps WHERE run_id=? AND type='case' AND status='succeeded' UNION ALL SELECT 1 FROM case_links WHERE kind='run' AND ref=? LIMIT 1").get(runId, runId, runId, runId);
    if (shown) return;
    if (alarmed && this.actedOn(wf, runId, alarmed)) return;
    // The rules are read only now: on a large event that is real work, and most runs have already shown the event.
    const body = ctx.event.body as unknown;
    const rules = (body && typeof body === "object" ? this.rulesRead.get(body) : undefined) ?? floorTriage({ verdict: "benign" }, JSON.stringify(body) ?? "");
    if (rules?.verdict !== "suspicious" && rules?.verdict !== "malicious") return;
    const title = `Rules read an attack, the workflow opened nothing: ${caseTitle(undefined, ctx.event)}`.slice(0, 200);
    const severity = rules.severity === "low" ? "medium" : rules.severity;
    const key = `floor|${wf.id}|${title}`;
    let cid = this.d.cases?.findCorrelated(key, 86_400_000);
    if (cid) this.d.cases!.attach(cid, { event_id: ctx.event.id, run_id: runId, severity, key });
    else if (this.d.cases) { cid = this.d.cases.create({ title, severity, tags: ["floor"], event_id: ctx.event.id, run_id: runId }); this.d.cases.setCorrelationKey(cid, key); }
    else {
      cid = id("case");
      this.d.db.prepare("INSERT INTO cases(id,title,severity,status,tags_json,event_id,run_id,created_at) VALUES(?,?,?,?,?,?,?,?)").run(cid, title, severity, "open", JSON.stringify(["floor"]), ctx.event.id, runId, this.now());
    }
    this.d.audit.append("engine", "ai.unseen_attack_shown", { run: runId, step, case: cid, rules: rules.rules.slice(0, 10) });
  }

  /**
   * A model alone never ranks an alert down. After an `ai` step the offline rules re-read the event locally; where the
   * model sits clearly below them, the severity later steps see is RAISED, and a "benign" verdict the model sent is
   * escalated (no other verdict is ever changed, and none is invented). The model's text stays in the record, the floor
   * says what it said, and the audit records every change.
   * "critical" is written only when the step's own schema names it: playbooks gate on `== 'high'`, so a word they never
   * mention would walk past their approval. Rules only know what they know: an attack no rule matches is not raised.
   */
  private raiseToFloor(json: unknown, s: Step, wf: Workflow, runId: string, ctx: RunCtx): { json: unknown; floor?: Record<string, unknown> } {
    let text = "";
    try { text = JSON.stringify(ctx.event.body) ?? ""; } catch { return { json }; }
    const heard = (json as { verdict?: unknown } | null | undefined)?.verdict;
    // A dismissal in other words is held to the same rules as "benign": the model's word choice must not decide who looks.
    const dismissal = typeof heard === "string" && DISMISSING.has(plainWord(heard)) ? plainWord(heard) : undefined;
    // Whatever else the model called it: only a word the engine knows as escalating counts as the model raising the alarm.
    // A triage that sends only a severity raises it with "high" or "critical", in the model's own reply, not the floor's.
    // A reply in any other shape (plain text, a nested or renamed key) to a step whose rating the workflow reads raised none.
    const rating = triageAnswer(json);
    if (rating && typeof rating.said === "string" && rating.alarms.has(plainWord(rating.said).replace(/[_-]+/g, " "))) ctx.alarmed ??= { step: s.id, ...this.lastChange() };
    else if (rating || readsRating(wf, s.id)) ctx.unseen ??= s.id;
    const t = floorTriage(dismissal ? { ...(json as object), verdict: "benign" } : json, text);
    if (!t) return { json };
    const read = ctx.event.body as unknown;
    if (read && typeof read === "object") this.rulesRead.set(read, { verdict: t.verdict, severity: t.severity, rules: t.rules });
    const props = (s.output_schema as { properties?: { severity?: { enum?: unknown }; verdict?: { enum?: unknown } } } | undefined)?.properties;
    const names = props?.severity?.enum;
    const word = t.raise_to === "critical" && Array.isArray(names) && names.includes("critical") ? "critical" : band3(t.raise_to);
    const rank = ["low", "medium", "high", "critical"];
    const raised = rank.indexOf(word) > rank.indexOf(t.model_severity);
    const severity = raised ? word : (json as { severity: unknown }).severity;
    // A "benign" the model sent is escalated to a word the step's schema allows; with no such word it stays and is flagged.
    const said = (json as { verdict?: unknown }).verdict;
    const benign = dismissal !== undefined;
    const allowed = props?.verdict?.enum;
    // APP-12: where the only objection is that the rules cannot confirm the benign (nothing raised, no steering) "unknown" is
    // the truthful word. It is written only when the step's schema lists it AND a person is sure to see it: listing a word,
    // or merely testing for it, does not show that, and a gate on suspicious-or-malicious must not be walked past.
    const unconfirmed = t.verdict === "unknown" && !t.steering && !raised && Array.isArray(allowed) && allowed.includes("unknown") && personSeesUnknown(wf.steps, s.id);
    const target = t.verdict === "malicious" ? "malicious" : unconfirmed ? "unknown" : "suspicious";
    const verdictWord = !benign ? undefined : !Array.isArray(allowed) ? target : escalationWord(allowed, target);
    // With no rating the rules know, there is no model severity to quote: "low" was only the base they compared against.
    const theirs = t.severity_known ? { model_severity: t.model_severity } : { severity_known: false };
    const floor = { ...theirs, severity, verdict: t.verdict, rules: t.rules, steering: t.steering, disagreements: t.disagreements,
      ...(benign ? { model_verdict: said, ...(verdictWord ? {} : { verdict_kept: "the step's verdict enum has no word to escalate to" }) } : {}) };
    // A dismissal no word could replace stands. It is on the record, and in the audit even when the severity did not move.
    if (benign && !verdictWord && !ctx.dry) this.d.audit.append("engine", "ai.dismissal_kept", { run: runId, step: s.id, verdict: dismissal, rules: t.rules.slice(0, 10) });
    if ((raised || verdictWord) && !ctx.dry) this.d.audit.append("engine", "ai.floor_raised", { run: runId, step: s.id, ...(t.severity_known ? { from: t.model_severity } : { severity_known: false }), ...(raised || t.severity_known ? { to: raised ? word : t.model_severity } : {}), ...(verdictWord ? { verdict_from: dismissal, verdict_to: verdictWord } : {}), rules: t.rules.slice(0, 10) });
    return { json: raised || verdictWord ? { ...(json as object), ...(raised ? { severity } : {}), ...(verdictWord ? { verdict: verdictWord } : {}) } : json, floor };
  }

  /**
   * Simulate a (draft) workflow against a stored event. Nothing leaves the box and nothing is persisted except one audit
   * entry: http/action requests are built and policy-checked (taint, egress, schema) but not sent, cases are not created,
   * approvals are assumed granted (and reported as such), waits are not waited. AI steps DO call the configured provider.
   * Every step reports its would-be input/output, with secrets masked, so an author sees exactly what a real run would do.
   */
  async dryRun(w: Workflow, ev: EventScope, o: { standIns?: boolean } = {}): Promise<{ outcome: string; error?: string; missing_secrets?: string[]; steps: { id: string; type: string; status: string; input?: unknown; output?: unknown; error?: string; note?: string }[] }> {
    const ctx: RunCtx = { event: ev, steps: {}, vars: {}, taint: {}, approvals: [], dry: true, replyless: true };
    const missing = new Set<string>();
    const unsent = new Set<string>(); // steps whose request was built and not sent: there is no reply for a later `when` to read
    const out: { id: string; type: string; status: string; input?: unknown; output?: unknown; error?: string; note?: string }[] = [];
    const runId = `dry_${id("run").slice(4)}`;
    const masked = (v: unknown, masks: string[]) => JSON.parse(maskText(JSON.stringify(v ?? null), [...masks, ...(this.inflight.get(runId) ?? [])])) as unknown;
    let outcome = "succeeded", error: string | undefined;
    for (let idx = 0; idx < w.steps.length; idx++) {
      const s = w.steps[idx]!;
      const refs = new Set<string>();
      const base: Ctx = { scope: { event: ctx.event, steps: ctx.steps, vars: ctx.vars }, refs, secretsOk: false };
      // Said on a skipped step too: "skipped" here must not read as "a real run never does this".
      const noReply = [...unsent].filter((u) => typeof s.when === "string" && pathsIn(s.when).some((p) => p[0] === "steps" && p[1] === u)); // only ever adds a note
      const replyNote = noReply.length ? `its condition reads the reply of ${noReply.join(", ")}, which a dry run never gets: whether a real run does this depends on that reply` : "";
      try {
        if (s.when && !evalExpr(s.when, base)) { ctx.steps[s.id] = { status: "skipped" }; this.propagateTaint(s, refs, ctx); out.push({ id: s.id, type: s.type, status: "skipped", ...(replyNote ? { note: replyNote } : {}) }); continue; }
        if (s.type === "approval") {
          ctx.approvals.push(idx);
          ctx.steps[s.id] = { status: "succeeded", output: { approved_by: "dry-run" } };
          out.push({ id: s.id, type: s.type, status: "would_wait", input: { message: String(resolve(s.message, base)).slice(0, 2000) }, note: "a real run pauses here for a human; the dry run assumes approval" });
          continue;
        }
        ctx.unset = o.standIns ? new Set() : undefined;
        const r = await this.runStep(s, idx, ctx, base, refs, runId, w);
        ctx.steps[s.id] = { status: "succeeded", output: r.output };
        this.propagateTaint(s, refs, ctx);
        const unset = [...(ctx.unset ?? [])].sort();
        for (const n of unset) missing.add(n);
        const standIn = unset.length ? `; ${UNSET}<name> stands for ${unset.join(", ")}, not set: a real run fails here until it is` : "";
        out.push({ id: s.id, type: s.type, status: r.wakeAt !== undefined ? "would_wait" : "succeeded", input: masked(r.input, r.masks), output: masked(r.output, r.masks), note: [r.wakeAt !== undefined ? `a real run parks until ${new Date(r.wakeAt).toISOString()}` : SIDE_EFFECTS.has(s.type) || standIn ? `not sent (dry run)${standIn}` : "", replyNote].filter(Boolean).join("; ") || undefined });
        if (s.type === "http" || s.type === "action") unsent.add(s.id);
      } catch (e) {
        const msg = maskText(e instanceof ExprError ? `expression: ${e.message}` : (e as Error).message, this.inflight.get(runId) ?? []);
        ctx.steps[s.id] = { status: "failed" };
        this.propagateTaint(s, refs, ctx);
        out.push({ id: s.id, type: s.type, status: "failed", error: msg });
        if (!carriesOn(s)) { outcome = "failed"; error = afterEarlier(ctx.failures, `${s.id}: ${msg}`); break; }
        if (s.fail_at_end === true) (ctx.failures ??= []).push(`${s.id}: ${msg}`.slice(0, 300));
      }
    }
    if (ctx.failures?.length && !error) { outcome = "failed"; error = endedFailed(ctx.failures); }
    this.inflight.delete(runId);
    this.d.audit.append("engine", "workflow.dry_run", { workflow: w.id, event: ev.id, outcome, steps: out.length });
    return { outcome, error, steps: out, ...(missing.size ? { missing_secrets: [...missing].sort() } : {}) };
  }

  /** A secret for a consumer. Scope refusals surface as expression errors (the step fails; the vault audited it). */
  private secret(name: string, consumer: { workflow?: string; pack?: string }, runId: string): string | undefined {
    let v: string | undefined;
    try { v = this.d.secrets.get(name, consumer); } catch (e) { throw new ExprError((e as Error).message); }
    if (v !== undefined) { const l = this.inflight.get(runId) ?? []; l.push(v); this.inflight.set(runId, l); } // masked even if the step then fails
    return v;
  }

  /** Run a request under the egress policy: pre-check (fail before any work), then every hop in safeFetch; audit refusals. */
  private async guardEgress<T>(where: { run: string; step: string; pack?: string }, req: HttpReq, extra: () => void, go: () => Promise<T>, standIn = false): Promise<T> {
    try {
      extra();
      if (!(standIn && unreadable(req.url))) checkUrl(new URL(req.url), { allowHosts: req.allowHosts, allowPrivate: true }); // private ranges are re-checked at connect time
      return await go();
    } catch (e) {
      if (!(e instanceof SsrfError)) throw e;
      this.d.audit.append("engine", "egress.blocked", { ...where, code: e.code, host: e.host });
      throw new Error(`egress_blocked (${e.code}): ${e.message}${where.pack ? ` [pack ${where.pack}]` : ""}`);
    }
  }

  /** Retry a step's request per its `retry` policy. Policy refusals (egress, taint, schema) and 4xx are final. */
  private async withRetry<T>(s: Step, runId: string, fn: () => Promise<T>): Promise<T> {
    if (s.retry === undefined) return fn();
    const p = retryPolicy(s.retry);
    for (let n = 1; ; n++) {
      try { return await fn(); } catch (e) {
        const cls = e instanceof SsrfError ? undefined : retryClass(e);
        if (!cls || !p.on.includes(cls) || n >= p.max_attempts) throw e;
        const delay = backoffDelay(p, n, this.d.rand);
        this.d.audit.append("engine", "step.retry", { run: runId, step: s.id, attempt: n, class: cls, delay_ms: delay });
        await (this.d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(delay);
      }
    }
  }

  /** Taint flows through data AND control: a step whose inputs or `when` read tainted data is tainted, whatever its outcome. */
  private propagateTaint(s: Step, refs: Set<string>, ctx: RunCtx) {
    const t = this.taintOf(refs, ctx);
    if (t >= 0) ctx.taint[s.id] = Math.max(ctx.taint[s.id] ?? -1, t);
  }

  /** An http request that uses AI-derived (tainted) values needs a human approval that came after the AI step. */
  /**
   * Action circuit breaker (workflow `limits.max_actions_per_hour`): every real side effect (http, pack action, agent tool call,
   * nested ones included) spends one unit of a sliding hour. Past the cap the step fails with breaker_tripped, so the run lands in
   * the dead-letter queue and continuing is a human decision; the first refusal in a window is audited (not every one).
   */
  private spendAction(wf: Workflow, runId: string) {
    const cap = wf.limits?.max_actions_per_hour;
    if (!cap) return;
    const t = this.now(), from = t - 3_600_000;
    this.d.db.prepare("DELETE FROM action_log WHERE workflow_id=? AND at<=?").run(wf.id, from);
    const used = (this.d.db.prepare("SELECT COUNT(*) n FROM action_log WHERE workflow_id=?").get(wf.id) as { n: number }).n;
    if (used >= cap) {
      const last = this.tripped.get(wf.id);
      if (last === undefined || last <= from) { this.tripped.set(wf.id, t); this.d.audit.append("engine", "workflow.breaker_tripped", { workflow: wf.id, run: runId, cap }); }
      throw new Error(`breaker_tripped: workflow ${wf.id} already performed ${used} actions in the last hour (limits.max_actions_per_hour = ${cap}); requeue from dead letters to continue, or raise the limit`);
    }
    this.d.db.prepare("INSERT INTO action_log(workflow_id, at) VALUES(?,?)").run(wf.id, t);
  }

  private requireApprovalForTaint(refs: Set<string>, ctx: RunCtx) {
    const t = this.taintOf(refs, ctx);
    if (t >= 0 && !ctx.approvals.some((a) => a > t)) throw new Error("tainted_input_requires_approval: add an approval step after the AI step");
  }

  private refuseIfHalted() {
    if (!this.halted) return;
    // Noted by run, not only thrown: loops, retries and the agent catch errors, and none of them may record this step.
    const at = runScope.getStore();
    if (at) this.cut.add(at.run);
    throw new Error("halted: this app sends nothing more");
  }

  private async httpCall(q: HttpReq, allowFailure: boolean): Promise<{ status: number; body: unknown; truncated: boolean }> {
    this.refuseIfHalted();
    const headers = { ...q.headers };
    let body: string | undefined;
    if (q.body !== undefined) { body = typeof q.body === "string" ? q.body : JSON.stringify(q.body); if (typeof q.body !== "string" && !Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) headers["content-type"] = "application/json"; }
    const f = this.d.fetcher ?? safeFetch;
    // The fetch's own total deadline is 30 s unless told otherwise: a step that asks for longer gets it, up to 60 s.
    const totalTimeoutMs = q.timeoutMs > 30_000 ? Math.min(q.timeoutMs, 60_000) : 30_000;
    const r = await f(q.url, { method: q.method, headers, body, timeoutMs: Math.min(q.timeoutMs, 60_000), totalTimeoutMs, allowPrivate: this.d.allowPrivate, allowHosts: q.allowHosts });
    const text = r.body.toString("utf8");
    let parsed: unknown = text.slice(0, 64_000);
    try { parsed = parseJsonExact(text); } catch { /* keep text */ }
    if (!(r.status >= 200 && r.status < 300) && !allowFailure) throw new HttpStatusError(r.status);
    return { status: r.status, body: parsed, truncated: r.truncated };
  }

  private taintOf(refs: Set<string>, ctx: RunCtx): number {
    let max = -1;
    if (refs.has("*")) for (const v of Object.values(ctx.taint)) max = Math.max(max, v);
    for (const r of refs) if (Object.hasOwn(ctx.taint, r)) max = Math.max(max, ctx.taint[r]!);
    return max;
  }

  private async runStep(s: Step, idx: number, ctx: RunCtx, base: Ctx, refs: Set<string>, runId: string, wf: Workflow): Promise<StepResult> {
    const spec = { ...s, id: undefined, type: undefined, when: undefined, continue_on_error: undefined, fail_at_end: undefined };
    switch (s.type) {
      case "set": {
        const vars = resolve(s.vars ?? {}, base) as Record<string, unknown>;
        const t = this.taintOf(refs, ctx), tainted = t >= 0;
        // Per-variable taint: reading vars.x later is tainted iff x was last assigned from tainted data.
        for (const k of Object.keys(vars)) { if (tainted) ctx.taint[`vars.${k}`] = t; else delete ctx.taint[`vars.${k}`]; }
        Object.assign(ctx.vars, vars);
        return { output: vars, input: s.vars, masks: [] };
      }
      case "log":
        return { output: { message: resolve(s.message ?? "", base) }, input: s.message, masks: [] };
      case "run_workflow": {
        // Sub-workflow: starts the target as its own run (own record, approvals, receipt) with event.body = input and
        // event.caller = { run, workflow, depth }. AI-derived input needs a human approval first, exactly like an http step,
        // because the child run starts untainted. Depth is capped so workflows cannot recurse without bound.
        const input = s.input === undefined ? {} : resolve(s.input, base);
        this.requireApprovalForTaint(refs, ctx);
        const depth = (((ctx.event as { caller?: { depth?: number } }).caller?.depth) ?? 0) + 1;
        if (depth > LIMITS.callDepth) throw new Error(`run_workflow: call depth ${depth} exceeds ${LIMITS.callDepth}`);
        const row = this.d.db.prepare("SELECT id,json,version,updated_by,enabled FROM workflows WHERE id=?").get(String(s.workflow)) as (WfRow & { enabled: number }) | undefined;
        if (!row) throw new Error(`run_workflow: no workflow "${String(s.workflow)}"`);
        if (row.enabled !== 1) throw new Error(`run_workflow: workflow "${row.id}" is disabled`);
        if (ctx.dry) return { output: { run_id: "dry_run", workflow: row.id }, input: { workflow: row.id, input }, masks: [] };
        const body = JSON.stringify(input ?? null);
        const ev: EventScope = { id: ctx.event.id, hook: `workflow:${wf.id}`, method: "CALL", content_type: "application/json", received_at: this.now(), headers: {}, query: {}, body: JSON.parse(body),
          raw_sha256: createHash("sha256").update(body).digest("hex") };
        (ev as EventScope & { caller: unknown }).caller = { run: runId, workflow: wf.id, depth };
        if (this.overLimit(JSON.parse(row.json) as Workflow, ev)) throw new Error(`run_workflow: workflow "${row.id}" is over its run limit`);
        const child = this.startRun(row, ev, `run:${runId}`);
        return { output: { run_id: child, workflow: row.id }, input: { workflow: row.id, input }, masks: [] };
      }
      case "lookup": {
        if (!this.d.tables) throw new Error("lookup: data tables are not available");
        const key = resolve(s.key, base);
        const row = this.d.tables.get(String(s.table), key);
        // Taint survives storage: a row written from AI-derived data taints this run from here on (approval needed after it).
        if (row?.tainted) ctx.taint[s.id] = Math.max(ctx.taint[s.id] ?? -1, idx);
        if (row?.deleted) return { output: { found: false, value: null, tainted: true }, input: { table: s.table, key }, masks: [] }; // tainted tombstone
        return { output: row ? { found: true, value: row.value, tainted: row.tainted, updated_at: row.updated_at, expires_at: row.expires_at } : { found: false, value: null }, input: { table: s.table, key }, masks: [] };
      }
      case "table_upsert":
      case "table_delete": {
        if (!this.d.tables) throw new Error(`${s.type}: data tables are not available`);
        const key = resolve(s.key, base);
        if (s.type === "table_delete") {
          if (ctx.dry) return { output: { deleted: "dry_run" }, input: { table: s.table, key }, masks: [] };
          const tainted = this.taintOf(refs, ctx) >= 0;
          return { output: { deleted: this.d.tables.remove(String(s.table), key, `run:${runId}`, { tainted }), tainted }, input: { table: s.table, key }, masks: [] };
        }
        const value = resolve(s.value, base);
        const ttl = s.ttl_s === undefined ? undefined : Number(resolve(s.ttl_s, base));
        const tainted = this.taintOf(refs, ctx) >= 0;
        if (ctx.dry) return { output: { key, tainted, dry_run: true }, input: { table: s.table, key, value, ttl_s: ttl }, masks: [] };
        const r = this.d.tables.upsert(String(s.table), key, value, { tainted, ttl_s: ttl, by: `run:${runId}` });
        return { output: { ...r, tainted }, input: { table: s.table, key, value, ttl_s: ttl }, masks: [] };
      }
      case "case": {
        const title = caseTitle(resolve(s.title ?? "Untitled", base), ctx.event);
        const sevRaw = String(resolve(s.severity ?? "medium", base));
        const sevWord = sevRaw.trim().toLowerCase();
        const sevKnown = ["low", "medium", "high", "critical"].includes(sevWord);
        const severity = sevKnown ? sevWord : "medium";
        // A source's own word for severity is never replaced silently.
        if (!sevKnown && !ctx.dry) this.d.audit.append("engine", "case.severity_replaced", { run: runId, step: s.id, given: maskText(sevRaw, this.inflight.get(runId) ?? []).slice(0, 40), used: severity });
        const tags = (Array.isArray(s.tags) ? (resolve(s.tags, base) as unknown[]) : []).map((t) => String(t).slice(0, 40)).slice(0, 10);
        // Correlation: repeats of the same key inside the window join the open case instead of opening another one.
        const corr = s.correlate as { key?: unknown; window_s?: number } | undefined;
        // Keys are scoped to THIS workflow (another workflow's senders cannot plant evidence on its cases), and a key that
        // resolved from a missing field never correlates (otherwise every alert lacking it would hide in one case).
        const kraw = corr ? resolve(corr.key, base) : undefined;
        const kstr = kraw === undefined || kraw === null ? "" : String(kraw).trim();
        const ckey = kstr && kstr !== "undefined" && kstr !== "null" ? `${wf.id}|${kstr.slice(0, 200)}` : "";
        if (ctx.dry) return { output: { case_id: "dry_run", title, severity, correlation_key: ckey || undefined }, input: spec, masks: [] };
        // A re-run joins what its earlier try opened. Not reported as `correlated`: a workflow may read that as "someone was
        // already told about this", and the failed try may have told nobody.
        const again = this.d.cases?.rejoinRerun(runId, { event_id: ctx.event.id, title, severity });
        if (again) {
          if (ckey) this.d.cases!.setCorrelationKey(again.case_id, ckey);
          return { output: { case_id: again.case_id, title, severity: again.severity, rejoined: true }, input: spec, masks: [] };
        }
        if (corr && ckey && this.d.cases) {
          const existing = this.d.cases.findCorrelated(ckey, (corr.window_s ?? 86_400) * 1000);
          if (existing) {
            const r = this.d.cases.attach(existing, { event_id: ctx.event.id, run_id: runId, severity, key: ckey });
            return { output: { case_id: existing, title, severity: r.severity, correlated: true, raised: r.raised }, input: spec, masks: [] };
          }
        }
        let cid: string;
        if (this.d.cases) { cid = this.d.cases.create({ title, severity, tags, event_id: ctx.event.id, run_id: runId }); if (ckey) this.d.cases.setCorrelationKey(cid, ckey); } // timeline, SLA, evidence by hash
        else {
          cid = id("case");
          this.d.db.prepare("INSERT INTO cases(id,title,severity,status,tags_json,event_id,run_id,created_at) VALUES(?,?,?,?,?,?,?,?)").run(cid, title, severity, "open", JSON.stringify(tags), ctx.event.id, runId, this.now());
          this.d.audit.append("engine", "case.created", { case: cid, run: runId, severity });
        }
        return { output: { case_id: cid, title, severity }, input: spec, masks: [] };
      }
      case "approval": {
        const message = String(resolve(s.message, base)).slice(0, 2000);
        // The approval row is written by the caller in the SAME transaction that parks the run (no orphan if we crash between).
        return { wait: true, input: { approval_id: id("apr"), message }, masks: [] };
      }
      case "ai": {
        const instruction = String(resolve(s.instruction, base));
        const input = s.input === undefined ? undefined : resolve(s.input, base);
        let data = input === undefined ? "" : typeof input === "string" ? input : JSON.stringify(input);
        let redactions = 0;
        if (s.redact !== false) { const r = pseudonymize(data, this.d.salt); data = r.text; redactions = r.count; }
        const prompt = `${instruction}\n<untrusted_data>\n${data.slice(0, 60_000)}\n</untrusted_data>`;
        let c: Completion, json: unknown, attempts = 1;
        if (s.output_schema !== undefined) {
          // AI-7: schema-validated output with one repair attempt (server/ai/structured.ts).
          const st = await completeStructured(this.aiFor(s, wf, runId, ctx), { system: SYSTEM_GUARD, prompt, triage: true }, s.output_schema as Schema);
          ctx.taint[s.id] = idx; // before validation: even "the model's output was invalid" is model-controlled
          if (!st.ok) throw new Error(`ai_output_invalid: ${st.errors.slice(0, 5).join("; ")}`);
          c = st.completions.at(-1)!; json = st.value; attempts = st.attempts;
        } else {
          c = await this.aiFor(s, wf, runId, ctx).complete({ system: SYSTEM_GUARD, prompt, triage: true });
          try { json = parseJsonExact(stripFence(c.text)); } catch { json = undefined; }
        }
        const need = Array.isArray(s.expect_keys) ? (s.expect_keys as string[]) : [];
        ctx.taint[s.id] = idx;
        if (need.length && (typeof json !== "object" || json === null || need.some((k) => !Object.hasOwn(json as object, k)))) throw new Error("ai_output_invalid: missing required keys");
        const floored = this.raiseToFloor(json, s, wf, runId, ctx);
        return { output: { text: c.text.slice(0, 20_000), json: floored.json, ...(floored.floor ? { floor: floored.floor } : {}), model: c.model, provider: c.provider, untrusted: true, redactions, attempts }, input: { instruction, prompt_chars: prompt.length, redactions }, masks: [] };
      }
      case "agent": {
        // Bounded agent (AI lane, server/ai/agent.ts): read tools run here with argument values selected verbatim from the
        // input or earlier results; act tools are only PROPOSED (tainted output -> a later approval + action step executes them).
        const { tools: allTools, errors } = toolsFromPacks(s.tools, this.d.packs ?? { action: () => undefined });
        if (errors.length) throw new Error(`agent_tools_invalid: ${errors.join("; ")}`);
        const tools = s.autonomy === "suggest" ? allTools.filter((t) => t.kind === "read") : allTools; // defence in depth: validation already refuses act tools here
        if (!tools.length) throw new Error("agent_tools_invalid: no read tools left for a suggest-only agent");
        const goal = String(resolve(s.goal, base));
        const input = s.input === undefined ? ctx.event.body : resolve(s.input, base);
        if (tools.some((t) => t.kind === "read")) this.requireApprovalForTaint(refs, ctx); // picks from AI-derived input are AI-derived
        const masks: string[] = [], requests: unknown[] = [];
        const r = await runAgent({ provider: this.aiFor(s, wf, runId, ctx), goal, context: input, tools, salt: this.d.salt, limits: limitsOf(s),
          exec: async (tool, args) => {
            // PAR-4 built-in tools are local and read-only (counts and event ids, never bodies); everything else is a pack action.
            if (isBuiltinTool(tool)) return relatedEvents(this.d.db, String((args as { indicator?: unknown })?.indicator ?? ""), { now: this.now(), excludeEventId: ctx.event.id });
            if (!ctx.dry) this.spendAction(wf, runId); // agent tool calls are actions too
            // The model wrote these arguments and may have copied the event into them: a chat message is escaped whole.
            const chat = this.d.packs?.action(tool)?.action.escape;
            const x = await this.invokeAction(tool, chat ? escapeFields(args, chat) : args, { run: runId, step: s.id, dry: ctx.dry, unset: ctx.unset, workflow: wf.id }); masks.push(...x.masks); requests.push(x.record); return x.output;
          } });
        ctx.taint[s.id] = idx;
        // The same last check as a plain triage: a conclusion that does not raise the alarm, or none, cannot leave a
        // recognised attack with no case. The agent's own words are not changed.
        const concluded = r.final?.verdict;
        if (concluded === "malicious" || concluded === "suspicious") ctx.alarmed ??= { step: s.id, ...this.lastChange() };
        else ctx.unseen ??= s.id;
        this.d.audit.append("engine", "agent.finished", { run: runId, step: s.id, status: r.status, stop: r.stop_reason, model_calls: r.usage.model_calls, proposed: r.proposed_actions.length, escalate: r.escalate });
        // AI-16: a bad verdict sweeps the local store for the alert's indicators, so the analyst sees scope, not one alert.
        // Ids and counts only (never other events' bodies). A failed hunt never fails the investigation.
        // The rules' reading counts too: a model that says "benign" must not also switch off the search for scope.
        const bad = (v: unknown) => v === "malicious" || v === "suspicious";
        const hunt = !ctx.dry && (bad(r.final?.verdict) || (!!r.floor?.disagreements.length && bad(r.floor.verdict))) ? this.autoHunt(ctx.event.id) : undefined;
        return { output: hunt ? { ...r, hunt } : r, input: { goal, tools: tools.map((t) => `${t.name}:${t.kind}`), requests }, masks };
      }
      case "ask": {
        const title = String(resolve(s.title, base)), message = String(resolve(s.message ?? "", base));
        const base_url = (this.d.publicUrl?.() ?? "").replace(/\/+$/, "");
        if (ctx.dry) return { output: { task_id: "tsk_dry_run", link: "/task/dry-run", url: `${base_url}/task/dry-run`, expires_at: null }, input: { title, message }, masks: [] };
        if (!this.d.tasks) throw new Error("ask: end-user tasks are not configured");
        const t = this.d.tasks.create({ run_id: runId, step_id: s.id, title, message, form: s.form as never, ttl_s: s.ttl_s as number | undefined, remind_after_s: (s.remind as { after_s?: number } | undefined)?.after_s });
        // Sealed in ctx (a copied DB holds no working link); opened only in the scope later steps resolve against; masked by value.
        const ci = (ctx.caps ??= []).push({ task: t.task_id, sealed: seal(this.capKey, t.token, `santo.cap/1|${runId}|${t.task_id}`) }) - 1;
        this.caps.set(runId, [...(this.caps.get(runId) ?? []), t.token]);
        const ref = `/task/${t.task_id}#t=${CAP_REF(ci)}`;
        return { output: { task_id: t.task_id, link: ref, url: `${base_url}${ref}`, expires_at: t.expires_at }, input: { title, message }, masks: [] };
      }
      case "wait": {
        if (s.task !== undefined) {
          const tid = String(resolve(s.task, base));
          if (ctx.dry) return { output: { answered: false, dry_run: true }, input: { task: tid }, masks: [] };
          const t = this.d.tasks?.get(tid);
          if (!t || t.run_id !== runId) throw new Error("wait: task must come from an ask step of this run");
          if (t.status === "answered") { if (this.askTaints(wf, t.step_id)) ctx.taint[s.id] = idx; return { output: { answered: true, answer: t.answer, answered_at: t.answered_at }, input: { task: tid }, masks: [] }; }
          if (t.status !== "pending") return { output: t.status === "cancelled" ? { answered: false, cancelled: true } : { answered: false, expired: true }, input: { task: tid }, masks: [] };
          return { wakeAt: t.expires_at, input: { task: tid }, masks: [] };
        }
        const secs = Number(resolve(s.seconds, base));
        if (!Number.isFinite(secs) || secs < 0) throw new Error("wait: seconds must be a non-negative number");
        const capped = Math.min(secs, LIMITS.waitMaxSeconds);
        return { wakeAt: this.now() + capped * 1000, input: { seconds: secs, capped_at: capped !== secs ? LIMITS.waitMaxSeconds : undefined }, masks: [] };
      }
      case "foreach": {
        const items = resolve(s.items, base);
        if (!Array.isArray(items)) throw new Error("foreach: items must resolve to an array");
        const max = Math.min(Number(s.max_items ?? LIMITS.foreachDefaultItems), LIMITS.foreachMaxItems);
        if (items.length > max) throw new Error(`foreach_limit: ${items.length} items exceeds max_items ${max}`);
        const conc = Math.min(Math.max(1, Number(s.concurrency ?? 1)), LIMITS.foreachConcurrency);
        const inner = { ...(s.do as Step), id: s.id };
        const out: unknown[] = new Array(items.length);
        const masks: string[] = [], noted: unknown[] = [];
        let next = 0;
        let failure: { e: unknown } | undefined;
        let mayHaveActed = false;
        const worker = async () => {
          while (!failure && next < items.length) {
            const i = next++;
            // Each item inherits the refs of the items expression, so items derived from AI output stay tainted.
            const iref = new Set(refs);
            const ib: Ctx = { scope: { ...base.scope, item: items[i], index: i }, refs: iref, secretsOk: false };
            try {
              if (inner.when && !evalExpr(inner.when, ib)) out[i] = { skipped: true };
              else { const r = await this.runStep(inner, idx, ctx, ib, iref, runId, wf); mayHaveActed ||= SIDE_EFFECTS.has(inner.type); out[i] = r.output; masks.push(...r.masks); noteCalls(noted, r.input); }
            } catch (e) {
              // Kept, not thrown: the step is not over while another worker's call is still out.
              if (e instanceof RebindNeeded) { failure ??= { e }; return; }
              mayHaveActed ||= SIDE_EFFECTS.has(inner.type); // a call that failed may still have reached the other system
              noteFailedTriage(inner, wf, ctx);
              if (!inner.continue_on_error) { failure ??= { e: new Error(`item ${i}: ${(e as Error).message}`) }; return; }
              out[i] = { error: (e as Error).message };
            } finally { for (const x of iref) refs.add(x); }
          }
        };
        await Promise.all(Array.from({ length: Math.min(conc, items.length) }, () => worker().catch((e: unknown) => { failure ??= { e }; })));
        if (failure && failure.e instanceof RebindNeeded && mayHaveActed) failure = { e: changedMidway() };
        if (failure) { noteFailedGroup(failure.e, { items: items.length, concurrency: conc, max_items: max }, noted, masks); throw failure.e; }
        return { output: { count: items.length, items: out }, input: { items: items.length, concurrency: conc, max_items: max, ...(noted.length ? { requests: noted } : {}) }, masks };
      }
      case "parallel": {
        const branches = (s.branches as Step[]).slice(0, LIMITS.parallelBranches);
        const masks: string[] = [], noted: unknown[] = [];
        let mayHaveActed = false;
        const settled = await Promise.allSettled(branches.map(async (b) => {
          const bref = new Set<string>();
          const bb: Ctx = { scope: base.scope, refs: bref, secretsOk: false };
          try {
            if (b.when && !evalExpr(b.when, bb)) { ctx.steps[b.id] = { status: "skipped" }; return "skipped"; }
            const r = await this.runStep(b, idx, ctx, bb, bref, runId, wf);
            mayHaveActed ||= SIDE_EFFECTS.has(b.type);
            ctx.steps[b.id] = { status: "succeeded", output: r.output };
            masks.push(...r.masks);
            noteCalls(noted, r.input);
            return "succeeded";
          } catch (e) {
            if (e instanceof RebindNeeded) throw e;
            mayHaveActed ||= SIDE_EFFECTS.has(b.type); // a call that failed may still have reached the other system
            ctx.steps[b.id] = { status: "failed" };
            noteFailedTriage(b, wf, ctx);
            if (!b.continue_on_error) throw new Error(`${b.id}: ${(e as Error).message}`);
            return "failed";
          } finally { this.propagateTaint(b, bref, ctx); for (const x of bref) refs.add(x); }
        }));
        const bad = settled.find((x) => x.status === "rejected") as PromiseRejectedResult | undefined;
        if (bad) {
          // allSettled has waited for every branch, so what the others sent is known by now.
          const why: unknown = bad.reason instanceof RebindNeeded && mayHaveActed ? changedMidway() : bad.reason;
          noteFailedGroup(why, { branches: branches.map((b) => b.id) }, noted, masks); throw why;
        }
        return { output: Object.fromEntries(branches.map((b, i) => [b.id, (settled[i] as PromiseFulfilledResult<string>).value])), input: { branches: branches.map((b) => b.id), ...(noted.length ? { requests: noted } : {}) }, masks };
      }
      case "http": {
        const used: string[] = [], names = new Set<string>();
        const c: Ctx = { scope: base.scope, refs, secretsOk: true, onSecret: (n) => {
          const v = this.secret(n, { workflow: wf.id }, runId);
          if (v === undefined) { if (!ctx.dry || !ctx.unset) throw new ExprError(`unknown secret ${n}`); ctx.unset.add(n); names.add(n); return UNSET + n; }
          used.push(v); names.add(n); return v;
        } };
        const req: HttpReq = {
          url: checkedUrl(String(s.url), (e) => templateText(evalExpr(e, c)) || (ctx.replyless && pathsIn(e).some(fromRun) ? NO_REPLY : "")),
          headers: Object.fromEntries(Object.entries((resolve(s.headers ?? {}, c) as Record<string, unknown>)).map(([k, v]) => [k, String(v)])),
          method: String(resolve(s.method ?? "GET", c)).toUpperCase(),
          body: s.body === undefined ? undefined : resolve(s.body, c),
          timeoutMs: Number(s.timeout_ms ?? 10_000),
          allowHosts: wf.egress?.allow, // undefined = any public host; private ranges are always blocked
        };
        this.requireApprovalForTaint(refs, ctx);
        this.checkBinding(ctx, bindKeyOf(s, base), httpDigest(this.bindKey, req), () => ({ step: bindKeyOf(s, base), type: "http", digest: httpDigest(this.bindKey, req), method: req.method, url: maskText(req.url, used), body_sha256: bodyDigest(this.bindKey, req.body), body_preview: bodyPreview(req.body, used), secrets: names.size ? [...names].sort() : undefined }));
        if (!ctx.dry) this.spendAction(wf, runId);
        const strict = process.env.SANTO_EGRESS === "allowlist";
        const r = await this.guardEgress({ run: runId, step: s.id }, req, () => {
          if (strict && !req.allowHosts) throw new SsrfError("no_allowlist", "SANTO_EGRESS=allowlist: this workflow declares no egress.allow", "");
        }, async () => (ctx.dry ? DRY : this.withRetry(s, runId, () => this.httpCall(req, s.allow_failure === true))), !!ctx.dry && !!ctx.unset?.size);
        const answered = (r as { status?: unknown }).status;
        if (!ctx.dry && req.method !== "GET" && req.method !== "HEAD" && typeof answered === "number" && answered < 300) this.noteIrreversible(runId, s.id, `http ${req.method} ${maskText(new URL(req.url).host, used)}`);
        return { output: r, input: { method: req.method, url: req.url, headers: req.headers, body: req.body, ...(names.size ? { secrets: [...names].sort() } : {}) }, masks: used }; // secret NAMES only
      }
      case "action": {
        const ref = String(s.action);
        const found = this.d.packs?.action(ref);
        if (!found) throw new Error(`unknown_action: no loaded pack provides "${ref}" (fail closed)`);
        if (found.action.requires_approval && !ctx.approvals.some((a) => a < idx)) throw new Error(`action_requires_approval: "${ref}" needs a human approval earlier in the run`);
        // Cut before the approval is asked for, so the card shows what will be sent.
        const { input, clipped } = clipText(s.input === undefined ? {} : actionInput(s.input, base, found.action.escape), found.action);
        this.requireApprovalForTaint(refs, ctx);
        this.checkBinding(ctx, bindKeyOf(s, base), actionDigest(this.bindKey, ref, input), () => ({ step: bindKeyOf(s, base), type: "action", digest: actionDigest(this.bindKey, ref, input), action: ref, input, ...(clipped.length ? { clipped } : {}) }));
        if (!ctx.dry) this.spendAction(wf, runId);
        const unknown = ctx.replyless ? unfilled(s.input, input) : undefined;
        const r = await this.withRetry(s, runId, () => this.invokeAction(ref, input, { unknown, run: runId, step: s.id, dry: ctx.dry, unset: ctx.unset, workflow: wf.id, blank: ctx.replyless && someRead(s.input, fromRun) ? NO_REPLY : undefined, clipped }));
        return { output: r.output, input: r.record, masks: r.masks };
      }
    }
    throw new Error(`unknown step type ${s.type}`);
  }

  /**
   * Execute one pack action with already-resolved input. Shared by the `action` step and by agent tool calls (AI lane).
   * The CALLER owns the approval and taint policy; this owns schema validation, secrets, egress and the request itself.
   * `masks` lists the secret values used, so the caller can scrub its own records.
   */
  async invokeAction(ref: string, given: unknown, where: { run: string; step: string; dry?: boolean; unset?: Set<string>; workflow?: string; compensate?: boolean; blank?: string; clipped?: string[]; unknown?: string[] }): Promise<{ output: unknown; record: unknown; masks: string[] }> {
    const found = this.d.packs?.action(ref);
    if (!found) throw new Error(`unknown_action: no loaded pack provides "${ref}" (fail closed)`);
    const { pack, action } = found;
    const fit = clipText(given, action), input = fit.input;
    const clipped = [...new Set([...(where.clipped ?? []), ...fit.clipped])];
    // A dry run's placeholder is not held to the field's length or format: the real value is not known there.
    const bad = [...validate(input, action.input_schema), ...blankInputs(input, action.input_schema ?? {})].filter((m) => !(where.dry && where.unknown?.some((k) => m.startsWith(`input.${k}:`))));
    if (bad.length) throw new Error(`input_invalid: ${bad.join("; ")}`);
    const pc = this.d.packConfig?.(pack.id) ?? {};
    const config = { ...(pack.config ?? {}), ...(pc.config ?? {}) };
    const egress = pc.egress_hosts ?? pack.egress_hosts;
    const declared = pack.secrets ?? [];
    const used: string[] = [];
    // The pack template sees only its validated input, its config and its declared secrets: never the event or other steps.
    const pctx: Ctx = { scope: { input, config }, refs: new Set(), secretsOk: true, onSecret: (n) => {
      if (!declared.includes(n)) throw new ExprError(`pack ${pack.id} did not declare secret ${n}`);
      const v = this.secret(n, { pack: pack.id, workflow: where.workflow }, where.run);
      if (v === undefined) {
        if (!where.dry || !where.unset) throw new ExprError(`unknown secret ${n} (set it for pack ${pack.id})`);
        where.unset.add(n); return UNSET + n;
      }
      used.push(v); return v;
    } };
    const h = action.http;
    const req: HttpReq = {
      url: packUrl(h.url, pctx, where.dry ? where.blank : ""),
      headers: Object.fromEntries(Object.entries((resolve(h.headers ?? {}, pctx) as Record<string, unknown>)).map(([k, v]) => [k, String(v)])),
      method: String(resolve(h.method ?? "GET", pctx)).toUpperCase(),
      body: h.body === undefined ? undefined : resolve(h.body, pctx),
      timeoutMs: Math.min(Number(h.timeout_ms ?? 10_000), 60_000),
      allowHosts: egress, // enforced on every redirect hop
    };
    if (!METHODS.has(req.method)) throw new Error(`pack ${pack.id}: method ${req.method} not allowed`);
    const hasHeader = (n: string) => Object.keys(req.headers).some((k) => k.toLowerCase() === n);
    if (req.body !== undefined && (h.body_encoding === "form" || pack.auth?.type === "aws_sigv4" || pack.auth?.type === "duo_hmac") && typeof req.body !== "string") {
      // Serialize now: form bodies by declaration, and signed requests because the signature covers the exact bytes sent.
      const form = h.body_encoding === "form";
      req.body = form ? formEncode(req.body) : JSON.stringify(req.body);
      if (!hasHeader("content-type")) req.headers["content-type"] = form ? "application/x-www-form-urlencoded" : "application/json";
    }
    // CORE-8 auth: credentials resolve from the pack's config and declared secrets only (no input), like the http template.
    const actx: Ctx = { scope: { config }, refs: new Set(), secretsOk: true, onSecret: pctx.onSecret };
    const at = { run: where.run, step: where.step, pack: pack.id };
    let send = async () => (where.dry ? DRY : this.httpCall(req, false));
    if (pack.auth?.type === "oauth2_client_credentials") {
      const a = { ...(resolve(pack.auth, actx) as OAuth2Auth), token_url: packUrl(pack.auth.token_url, actx) };
      const key = TokenCache.key([pack.id, a.token_url, a.client_id, a.client_secret, a.scope ?? "", a.audience ?? ""]);
      const own = hasHeader("authorization");
      const bearer = async () => {
        const t = where.dry ? "dry-run-token" : await this.tokens.get(key, () => this.fetchToken(a, egress, at));
        used.push(t); const l = this.inflight.get(where.run) ?? []; l.push(t); this.inflight.set(where.run, l);
        if (!own) req.headers.authorization = `Bearer ${t}`;
      };
      await this.guardEgress(at, { ...req, url: a.token_url }, () => {}, bearer, !!where.dry && !!where.unset?.size);
      const first = send;
      // A token revoked or expired early: refresh once on 401, then give up (a second 401 is a real authorization failure).
      send = async () => { try { return await first(); } catch (e) { if (!(e instanceof HttpStatusError) || e.status !== 401 || where.dry) throw e; this.tokens.invalidate(key); await bearer(); return first(); } };
    } else if (pack.auth?.type === "aws_sigv4") {
      const a = resolve(pack.auth, actx) as SigV4Auth;
      Object.assign(req.headers, sigv4({ method: req.method, url: req.url, headers: req.headers, body: req.body as string | undefined }, a, this.now()));
    } else if (pack.auth?.type === "duo_hmac") {
      // The signature covers form params only: a JSON body would be sent unsigned, so it is refused.
      if (req.body !== undefined && h.body_encoding !== "form") throw new Error(`pack ${pack.id}: duo_hmac requests need body_encoding "form"`);
      Object.assign(req.headers, duoSign({ method: req.method, url: req.url, body: req.body as string | undefined }, resolve(pack.auth, actx) as DuoAuth, this.now()));
    }
    const r = await this.guardEgress(at, req, () => {}, send, !!where.dry && !!where.unset?.size);
    const output = action.output === undefined ? r : resolve(action.output, { scope: { response: r, input, config }, refs: new Set(), secretsOk: false });
    if (action.undo && !where.dry && where.compensate !== false) {
      // Reversible action: remember how to undo exactly what was done (input resolved now, from this call's input and reply).
      const undoInput = action.undo.input === undefined ? {} : resolve(action.undo.input, { scope: { input, output, response: r, config }, refs: new Set(), secretsOk: false });
      const undoRef = `${pack.id}.${action.undo.action}`;
      this.d.db.prepare("INSERT INTO compensations(run_id,step_id,action,undo_action,input_json,status,created_at) VALUES(?,?,?,?,?,?,?)").run(where.run, where.step, ref, undoRef, JSON.stringify(undoInput), "pending", this.now());
      this.d.audit.append("engine", "compensation.recorded", { run: where.run, step: where.step, action: ref, undo: undoRef });
    } else if (!action.undo && !where.dry && where.compensate !== false && !isReadOnly(action)) this.noteIrreversible(where.run, where.step, ref);
    // A reply the pack's own rule does not accept is marked, never failed: the change may have happened, so the step goes on
    // (and keeps its undo) while the record and the audit say it is not confirmed. A rollback judges its undo itself.
    const unconfirmed = !where.dry && where.compensate !== false && action.accepted_when !== undefined && !acceptedBy(action.accepted_when, output, input);
    if (unconfirmed) {
      this.d.db.prepare("UPDATE runs SET unconfirmed=1 WHERE id=?").run(where.run); // kept on the run, so a list of runs can say it
      this.d.audit.append("engine", "action.unconfirmed", { run: where.run, step: where.step, action: ref });
    }
    return { output, record: { action: ref, pack_version: pack.version, pack_sha256: pack.sha256, input, ...(clipped.length ? { clipped } : {}), request: { method: req.method, url: req.url, headers: req.headers, body: req.body }, ...(unconfirmed ? { confirmed: false } : {}) }, masks: used };
  }

  /**
   * Roll back a finished run's reversible actions: the recorded undos run newest-first through invokeAction (same schema,
   * secrets, egress allowlist and masking as any pack call), stop at the first failure (retry later picks up from there), never
   * spend the circuit breaker (a rollback must work when the breaker has tripped), and record nothing new to undo.
   */
  async rollbackRun(runId: string, byRaw: string, noteRaw = "", sharedOk = false): Promise<{ ok: boolean; error?: string; shared?: { seq: number; undo: string; run: string }[]; results?: { seq: number; action: string; undo: string; status: string; error?: string }[]; not_undone?: { step_id: string; action: string; times: number }[] }> {
    const by = byRaw.replace(/[|\x00-\x1f\x7f]/g, "_").slice(0, 60) || "operator";
    const run = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(runId) as (Row & { status: string; workflow_id: string }) | undefined;
    if (!run) return { ok: false, error: "not_found" };
    if (!["succeeded", "failed", "rejected"].includes(run.status)) return { ok: false, error: "run is still active: roll back after it ends" };
    // Un-containing is a decision someone will ask about later: a reason is required, and separation of duties applies as in decide().
    const note = noteRaw.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 500);
    if (!note) return { ok: false, error: "note_required: say why this run is being rolled back" };
    const sod = sodViolation({ separation_of_duties: this.workflowOf(run).separation_of_duties, approver: by, triggered_by: run.triggered_by as string | null, workflow_author: run.workflow_author as string | null });
    if (sod) { this.d.audit.append(`human:${by}`, "rollback.refused", { run: runId, reason: sod }); return { ok: false, error: sod }; }
    type C = { seq: number; step_id: string; action: string; undo_action: string; input_json: string };
    let comps: C[] = [];
    let shared: { seq: number; undo: string; run: string }[] = [];
    this.tx(() => { // claim atomically: two rollbacks at once cannot both execute an undo
      comps = this.d.db.prepare("SELECT seq, step_id, action, undo_action, input_json FROM compensations WHERE run_id=? AND status IN ('pending','failed') ORDER BY seq DESC").all(runId) as C[];
      shared = this.sharedUndos(runId);
      if (shared.length && !sharedOk) return;
      if (comps.length) this.d.db.prepare("UPDATE compensations SET status='running' WHERE run_id=? AND status IN ('pending','failed')").run(runId);
    });
    const not_undone = this.notUndone(runId);
    if (!comps.length) return { ok: false, error: "nothing to roll back", not_undone };
    if (shared.length && !sharedOk) {
      const others = [...new Set(shared.map((x) => x.run))];
      const error = `shared_with_other_run: ${others.slice(0, 5).join(", ")}${others.length > 5 ? ` and ${others.length - 5} more` : ""} did the same thing to the same target and has not been rolled back; undoing it here undoes it there too. Send shared_ok to roll back anyway.`;
      this.d.audit.append(`human:${by}`, "rollback.refused", { run: runId, reason: "shared_with_other_run", others: others.slice(0, 20) });
      return { ok: false, error, shared: shared.slice(0, 50), not_undone };
    }
    this.d.audit.append(`human:${by}`, "run.rollback_started", { run: runId, undos: comps.length, note, ...(shared.length ? { shared_ok: [...new Set(shared.map((x) => x.run))].slice(0, 20) } : {}) });
    const results: { seq: number; action: string; undo: string; status: string; error?: string }[] = [];
    let failed = false;
    for (const c of comps) {
      if (failed) { this.d.db.prepare("UPDATE compensations SET status='pending' WHERE seq=?").run(c.seq); results.push({ seq: c.seq, action: c.action, undo: c.undo_action, status: "pending" }); continue; }
      try {
        const x = await this.invokeAction(c.undo_action, JSON.parse(c.input_json), { run: runId, step: `undo:${c.step_id}`, workflow: run.workflow_id, compensate: false });
        // A request that went through is not an undo that happened: the pack says how to read the service's own answer.
        const rule = this.d.packs?.action(c.undo_action)?.action.accepted_when;
        if (rule && !acceptedBy(rule, x.output, JSON.parse(c.input_json)))
          throw new Error(`undo_not_accepted: the service answered, but did not accept the undo: ${maskText(JSON.stringify(x.output ?? null), x.masks).slice(0, 300)}`);
        this.d.db.prepare("UPDATE compensations SET status='done', done_at=?, done_by=?, error=NULL WHERE seq=?").run(this.now(), by, c.seq);
        this.d.audit.append(`human:${by}`, "compensation.done", { run: runId, seq: c.seq, undo: c.undo_action });
        results.push({ seq: c.seq, action: c.action, undo: c.undo_action, status: "done" });
      } catch (e) {
        const msg = maskTaskLinks(String((e as Error).message ?? e)).slice(0, 500);
        this.d.db.prepare("UPDATE compensations SET status='failed', done_at=?, done_by=?, error=? WHERE seq=?").run(this.now(), by, msg, c.seq);
        this.d.audit.append(`human:${by}`, "compensation.failed", { run: runId, seq: c.seq, undo: c.undo_action, error: msg });
        results.push({ seq: c.seq, action: c.action, undo: c.undo_action, status: "failed", error: msg });
        failed = true;
      }
    }
    return { ok: !failed, results, not_undone };
  }

  private noteIrreversible(run: string, step: string, action: string): void {
    this.d.db.prepare("INSERT INTO irreversible(run_id,step_id,action,created_at) VALUES(?,?,?,?)").run(run, step, action, this.now());
  }

  /** What this run changed that SANTO has no undo for (a pack action that declares none, or an http request that is not a
   *  read), so a rollback is never read as "everything is back". Only requests the service answered with success. */
  notUndone(runId: string): { step_id: string; action: string; times: number }[] {
    return (this.d.db.prepare("SELECT step_id, action, COUNT(*) AS times FROM irreversible WHERE run_id=? GROUP BY step_id, action ORDER BY MIN(seq) LIMIT 50").all(runId) as { step_id: string; action: string; times: number }[]).map((r) => ({ ...r }));
  }

  /** This run's open undos whose target another run also holds open, so running one releases what that run still counts on.
   *  Same undo action and same target, however the request listed it (see targetsOf). An undo keyed on a vendor's per-call
   *  id never matches. */
  sharedUndos(runId: string): { seq: number; undo: string; run: string }[] {
    type Row = { seq: number; run_id: string; undo_action: string; input_json: string };
    const mine = this.d.db.prepare("SELECT seq, run_id, undo_action, input_json FROM compensations WHERE run_id=? AND status IN ('pending','failed') ORDER BY seq DESC").all(runId) as Row[];
    if (!mine.length) return [];
    const actions = [...new Set(mine.map((c) => c.undo_action))];
    const others = this.d.db.prepare(`SELECT seq, run_id, undo_action, input_json FROM compensations WHERE run_id<>? AND status IN ('pending','failed','running') AND undo_action IN (${actions.map(() => "?").join(",")})`).all(runId, ...actions) as Row[];
    const held = new Map<string, { run: string; lists: Set<string>[] }[]>();
    for (const c of others) {
      const t = targetsOf(c.undo_action, c.input_json);
      let at = held.get(t.key);
      if (!at) held.set(t.key, (at = []));
      at.push({ run: c.run_id, lists: t.lists });
    }
    return mine.flatMap((c) => {
      const t = targetsOf(c.undo_action, c.input_json);
      const runs = new Set((held.get(t.key) ?? []).filter((o) => t.lists.every((l, i) => !l.isDisjointFrom(o.lists[i]!))).map((o) => o.run));
      return [...runs].sort().map((run) => ({ seq: c.seq, undo: c.undo_action, run }));
    });
  }

  /** OAuth2 client-credentials exchange, held to the pack's egress allowlist. The reply is never recorded. */
  private async fetchToken(a: OAuth2Auth, egress: readonly string[], at: { run: string; step: string; pack: string }): Promise<{ token: string; expires_in_s: number }> {
    const t = tokenRequest(a);
    const q: HttpReq = { method: "POST", url: a.token_url, headers: t.headers, body: t.body, timeoutMs: 10_000, allowHosts: egress };
    let r: { status: number; body: unknown };
    try { r = await this.guardEgress(at, q, () => {}, () => this.httpCall(q, false)); } catch (e) {
      throw new Error(e instanceof HttpStatusError ? `oauth2_token_failed: token endpoint answered ${e.status}` : (e as Error).message);
    }
    const tok = tokenFrom(r.body);
    this.d.audit.append("engine", "oauth2.token", { ...at, expires_in_s: tok.expires_in_s });
    return tok;
  }

  /** Human decision on a pending approval. Resumes or ends the run. */
  /** The form (if any) an approval asks the approver to fill in. */
  formOf(runId: string, stepIdx: number): Schema | undefined {
    const run = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(runId) as Row | undefined;
    return run ? (this.workflowOf(run).steps[stepIdx]?.form as Schema | undefined) : undefined;
  }

  /**
   * Everything parked, oldest first, with what it waits on: a console approval (message, preview, form), an end-user task
   * (status and expiry, never the token) or a timer. One list for the console's "waiting on" inbox.
   */
  waiting(limit = 200): { run_id: string; workflow_id: string; step: string; since: number; waiting_on: "approval" | "task" | "timer"; approval?: { id: string; message: string; kind: string; requested_at: number; expires_at: number | null; covers: number }; task?: { id: string; status: string; expires_at: number }; wake_at?: number | null }[] {
    const runs = this.d.db.prepare("SELECT id, workflow_id, wf_json, cursor, status, wake_at, created_at FROM runs WHERE status IN ('waiting_approval','waiting_timer') ORDER BY created_at LIMIT ?").all(Math.min(Math.max(1, limit), 1000)) as Row[];
    return runs.map((r) => {
      const idx = r.cursor as number;
      const s = this.workflowOf(r).steps[idx];
      const st = this.d.db.prepare("SELECT started_at, input_json FROM run_steps WHERE run_id=? AND idx=?").get(r.id as string, idx) as { started_at: number; input_json: string | null } | undefined;
      const base = { run_id: r.id as string, workflow_id: r.workflow_id as string, step: s?.id ?? String(idx), since: st?.started_at ?? (r.created_at as number) };
      if (r.status === "waiting_approval") {
        const a = this.d.db.prepare("SELECT id, message, kind, requested_at, expires_at, preview_json FROM approvals WHERE run_id=? AND step_idx=? AND status='pending' ORDER BY requested_at DESC LIMIT 1").get(r.id as string, idx) as Row | undefined;
        const covers = a?.preview_json ? (JSON.parse(a.preview_json as string) as Preview).items.length : 0;
        return { ...base, waiting_on: "approval" as const, approval: a ? { id: a.id as string, message: a.message as string, kind: (a.kind as string | null) ?? "step", requested_at: a.requested_at as number, expires_at: (a.expires_at as number | null) ?? null, covers } : undefined };
      }
      const tid = st?.input_json ? (JSON.parse(st.input_json) as { task?: string }).task : undefined;
      const t = tid ? this.d.tasks?.get(tid) : undefined;
      if (t) return { ...base, waiting_on: "task" as const, task: { id: t.id, status: t.status, expires_at: t.expires_at } };
      return { ...base, waiting_on: "timer" as const, wake_at: (r.wake_at as number | null) ?? null };
    });
  }

  /**
   * PAR-9 reminder: run the ask step's declared remind.step once, in the run's own context (so it can template
   * steps.<ask>.output.url), under the same rules as any step (taint, egress, breaker, secrets), and audit the outcome. It
   * changes nothing in the run itself; failures are audited, masked, and never fail the run.
   */
  private async sendReminder(t: { id: string; run_id: string; step_id: string }) {
    const run = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(t.run_id) as Row | undefined;
    if (!run || !["waiting_timer", "queued", "running"].includes(run.status as string)) { this.d.audit.append("engine", "task.reminded", { task: t.id, run: t.run_id, ok: false, error: "run is no longer active" }); return; }
    const wf = this.workflowOf(run);
    const idx = wf.steps.findIndex((x) => x.id === t.step_id);
    const rm = wf.steps[idx]?.remind as { step?: Step } | undefined;
    if (idx < 0 || !rm?.step) return;
    const ctx = JSON.parse(run.ctx_json as string) as RunCtx;
    if (ctx.caps?.length) this.caps.set(t.run_id, this.capabilities(t.run_id, ctx));
    const refs = new Set<string>();
    try {
      await this.runStep({ ...rm.step, id: `${t.step_id}_remind` }, idx, ctx, { scope: { event: ctx.event, steps: this.stepsView(t.run_id, ctx), vars: ctx.vars }, refs, secretsOk: false }, refs, t.run_id, wf);
      this.d.audit.append("engine", "task.reminded", { task: t.id, run: t.run_id, ok: true });
    } catch (e) {
      this.d.audit.append("engine", "task.reminded", { task: t.id, run: t.run_id, ok: false, error: maskTaskLinks(maskText(String((e as Error).message ?? e), this.caps.get(t.run_id) ?? [])).slice(0, 500) });
    }
  }

  /** PAR-9: what an end-user task page shows (undefined unless the token matches an open task). */
  viewTask(taskId: string, token: unknown) { return this.d.tasks?.view(taskId, token); }

  /**
   * PAR-9: an end user submits a task's form. The answer is recorded (validated, once); if the run is already parked on the
   * `wait {task}` step for it, the run resumes now with the answer; otherwise that wait step finds it answered when it runs.
   * An answer is NOT an approval: ctx.approvals is untouched, so tainted data still needs a console approval before it acts.
   */
  answerTask(taskId: string, token: unknown, answer: unknown): { ok: boolean; error?: string; errors?: string[] } {
    if (!this.d.tasks) return { ok: false, error: "not_found" };
    let resume: string | undefined;
    let res: ReturnType<Tasks["answer"]> | undefined;
    this.tx(() => {
      res = this.d.tasks!.answer(taskId, token, answer);
      if (res.ok) resume = this.resumeAnswered(taskId, res.run_id);
    });
    if (resume) this.schedule(resume);
    return res!.ok ? { ok: true } : { ok: false, error: res!.error, errors: (res as { errors?: string[] }).errors };
  }

  /** Before a covered request goes out: it must be exactly what the last approval previewed. */
  private checkBinding(ctx: RunCtx, key: string, digest: string, item: () => BindItem) {
    if (ctx.collect) { ctx.collect.push(item()); return; }
    if (ctx.dry || !ctx.bound) return;
    const want = ctx.bound.items[key];
    if (want !== undefined && want !== digest) throw new RebindNeeded([item()]);
  }

  /**
   * Before a bound foreach/parallel runs for real: simulate it once (dry) and compare ALL its requests with what was approved,
   * including items that were never approved (the list grew). Any difference re-asks BEFORE the first item is sent, so a retry
   * after re-approval never repeats items that already went out.
   */
  private async precheckGroup(s: Step, idx: number, ctx: RunCtx, runId: string, wf: Workflow) {
    const bound = ctx.bound;
    if (ctx.dry || !bound || (s.type !== "foreach" && s.type !== "parallel")) return;
    const keys = Object.keys(bound.items);
    const branchIds = s.type === "parallel" ? (s.branches as Step[]).map((b) => b.id) : [];
    if (!keys.some((k) => k.startsWith(`${s.id}#`) || branchIds.includes(k))) return;
    const sim = structuredClone(ctx) as RunCtx;
    sim.dry = true; sim.bound = undefined; sim.collect = [];
    await this.runStep(s, idx, sim, { scope: { event: sim.event, steps: this.stepsView(runId, sim), vars: sim.vars }, refs: new Set(), secretsOk: false }, new Set(), runId, wf);
    const changed = sim.collect.filter((i) => bound.items[i.step] !== i.digest);
    if (changed.length) throw new RebindNeeded(sim.collect); // the WHOLE group is re-approved (and then bound), not just what changed
  }

  /**
   * Approval binding preview: dry-simulate the top-level steps from `start` until the next gate or non-deterministic step
   * (approval, ask, wait, ai, agent, sub-workflow, foreach/parallel) or a step that reads a previewed side effect's reply
   * (a dry reply is not the real one). Each http/action request is recorded with its digest; secrets are masked in what is
   * shown and only digested. Nothing is sent or written (dry). `approvedAt` counts as granted, as it will be on approval.
   */
  private async previewFrom(wf: Workflow, start: number, ctx: RunCtx, runId: string, approvedAt: number): Promise<Preview> {
    const sim = structuredClone(ctx) as RunCtx;
    sim.dry = true; sim.bound = undefined; sim.approvals = [...sim.approvals, approvedAt];
    const items: BindItem[] = [], effects = new Set<string>([wf.steps[approvedAt]!.id]); // the approval's own output (form answers) is unknown until it is decided
    const cases: CasePreview[] = [];
    const done = (complete: boolean, stopped_at?: string): Preview => ({ binding: BINDING_SCHEME, items, complete, ...(stopped_at ? { stopped_at } : {}), ...(cases.length ? { cases } : {}) });
    const STOP = new Set(["approval", "ask", "wait", "ai", "agent", "run_workflow"]);
    sim.collect = [];
    for (let i = start; i < wf.steps.length; i++) {
      const s = wf.steps[i]!;
      if (STOP.has(s.type)) return done(false, s.id);
      const refs = new Set<string>();
      const base: Ctx = { scope: { event: sim.event, steps: this.stepsView(runId, sim), vars: sim.vars }, refs, secretsOk: false };
      try {
        if (s.when && !evalExpr(s.when, base)) { sim.steps[s.id] = { status: "skipped" }; if ([...refs].some((x) => effects.has(x))) return done(false, s.id); continue; }
        const before = sim.collect.length;
        const r = await this.runStep(s, i, sim, base, refs, runId, wf);
        if ([...refs].some((x) => effects.has(x) || x === "*")) return done(false, s.id);
        this.propagateTaint(s, refs, sim); // so what is derived from AI output is marked in the preview
        if (s.type === "case") {
          const c = r.output as { title: string; severity: string };
          const masks = [...r.masks, ...(this.caps.get(runId) ?? [])];
          cases.push({ step: s.id, title: maskTaskLinks(maskText(c.title, masks)), severity: c.severity, ai_derived: this.taintOf(refs, sim) >= 0 });
        }
        const got = sim.collect.slice(before);
        // Shown masked: secret values never appear in a preview (only their digests, keyed).
        for (const it of got) items.push({ ...it, input: it.input === undefined ? undefined : JSON.parse(maskText(JSON.stringify(it.input ?? null), r.masks)) });
        if (got.length) effects.add(s.id);
        if (s.type === "parallel") for (const b of s.branches as Step[]) if (got.some((g) => g.step === b.id)) effects.add(b.id);
        sim.steps[s.id] = { status: "succeeded", output: r.output };
      } catch { return done(false, s.id); }
    }
    return done(true);
  }

  private autoHunt(eventId: string): { summary: string; scope?: unknown; truncated?: boolean; skipped?: boolean } | undefined {
    const skip = (why: string) => ({ skipped: true, summary: `automatic hunt skipped (${why}): an analyst can run it for this event` });
    try {
      if (this.now() - this.lastAutoHunt < AUTO_HUNT.minIntervalMs) return skip("another ran moments ago");
      const own = this.d.db.prepare("SELECT LENGTH(body) AS n FROM events WHERE id = ?").get(eventId) as { n: number | null } | undefined;
      if ((own?.n ?? 0) > AUTO_HUNT.maxAlertBytes) return skip("this alert is too large to sweep inline");
      this.lastAutoHunt = this.now();
      const h = retroHunt(this.d.db, eventId, { now: this.now(), maxBytes: AUTO_HUNT.maxBytes });
      return "error" in h ? undefined : { summary: h.summary, scope: h.scope, truncated: h.truncated };
    } catch { return undefined; } // a failed hunt never fails the investigation
  }

  /** AI-15: `budget_usd_per_day` on an ai/agent step. Over the cap this workflow's AI runs on the offline analyst until
   *  UTC midnight: triage continues, other workflows keep their budget, and the audit says why. */
  private aiFor(s: Step, wf: Workflow, runId: string, ctx: RunCtx): AIProvider {
    const p = this.budgetedAi(s, wf, runId, ctx);
    return { name: p.name, complete: async (req) => { this.refuseIfHalted(); try { return await p.complete({ ...req, stopped: () => this.halted }); } catch (e) { this.refuseIfHalted(); throw e; } } };
  }

  private budgetedAi(s: Step, wf: Workflow, runId: string, ctx: RunCtx): AIProvider {
    if (typeof s.budget_usd_per_day !== "number") return this.d.ai;
    const p = withWorkflowBudget(this.d.ai, new OfflineProvider(), { limitUsd: s.budget_usd_per_day, spent: () => workflowSpendToday(this.d.db, wf.id, this.now()) });
    if (!ctx.dry && p.capped()) this.d.audit.append("engine", "ai.workflow_budget_reached", { run: runId, step: s.id, workflow: wf.id, limit_usd: s.budget_usd_per_day });
    return p;
  }

  /**
   * AI-19: what the approver needs to see about an agent's proposals: why, on what evidence, and what to doubt. Covers the
   * agent steps since the previous approval. as_proposed says whether a previewed request is exactly that tool with those
   * arguments; when none is, the text says so instead of implying the proposal is what will be sent.
   */
  private rationaleFor(wf: Workflow, runId: string, approvalIdx: number, preview: Preview): ProposalNote[] {
    let from = approvalIdx - 1;
    while (from >= 0 && wf.steps[from]!.type !== "approval") from--;
    const rows = this.d.db.prepare("SELECT step_id, output_json FROM run_steps WHERE run_id=? AND type='agent' AND status='succeeded' AND idx > ? AND idx < ? ORDER BY idx").all(runId, from, approvalIdx) as { step_id: string; output_json: string | null }[];
    const out: ProposalNote[] = [];
    for (const row of rows) {
      try {
        const r = JSON.parse(row.output_json ?? "null") as AgentResult;
        for (const a of r.proposed_actions.slice(0, 5)) {
          const asProposed = preview.items.some((i) => i.action === a.tool && canon(i.input) === canon(a.args));
          const lines = proposalRationale(r, a).text.split("\n");
          if (!asProposed) lines[lines.length - 1] = "AI output is untrusted. No previewed request matches this proposal exactly: check the requests listed with this approval, they are what approving covers.";
          out.push({ step: row.step_id, tool: a.tool, as_proposed: asProposed, text: lines.join("\n") });
        }
      } catch { /* a truncated or unreadable record has no rationale; the approval itself still stands */ }
    }
    return out.slice(0, 10);
  }

  /** AI-18: re-run a recorded agent step from its transcript, with no model and no tool calls, and report divergences. */
  async replayStep(runId: string, stepId: string, byRaw: string): Promise<{ ok: true; identical: boolean; diffs: string[] } | { ok: false; error: "not_found" | "not_replayable"; detail?: string }> {
    const run = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(runId) as Row | undefined;
    const rec = run && this.d.db.prepare("SELECT idx, type, output_json FROM run_steps WHERE run_id=? AND step_id=?").get(runId, stepId) as { idx: number; type: string; output_json: string | null } | undefined;
    if (!run || !rec) return { ok: false, error: "not_found" };
    const wf = this.workflowOf(run), s = wf.steps[rec.idx];
    const no = (detail: string) => ({ ok: false as const, error: "not_replayable" as const, detail });
    if (rec.type !== "agent" || !s || s.type !== "agent") return no("not a top-level agent step");
    let recorded: AgentResult;
    try { recorded = JSON.parse(rec.output_json ?? "null") as AgentResult; } catch { return no("the record is not readable"); }
    if (!Array.isArray(recorded?.transcript) || !recorded.transcript.length) return no("no transcript recorded (the step failed, or its record was too large to keep)");
    const { tools: all, errors } = toolsFromPacks(s.tools, this.d.packs ?? { action: () => undefined });
    if (errors.length) return no("the step's tools no longer resolve: " + errors.join("; ").slice(0, 300));
    const ctx = JSON.parse(run.ctx_json as string) as RunCtx;
    const earlier = new Set(wf.steps.slice(0, rec.idx).map((x) => x.id));
    const sim: RunCtx = { ...ctx, steps: Object.fromEntries(Object.entries(ctx.steps).filter(([k]) => earlier.has(k))) };
    // vars are the run's latest: a later set step that changed a var the goal reads shows up as "prompt differs", never as a pass.
    const base: Ctx = { scope: { event: sim.event, steps: this.stepsView(runId, sim), vars: sim.vars }, refs: new Set(), secretsOk: false };
    let r;
    try {
      const tools = s.autonomy === "suggest" ? all.filter((t) => t.kind === "read") : all;
      r = await replayAgent({ goal: String(resolve(s.goal, base)), context: s.input === undefined ? ctx.event.body : resolve(s.input, base), tools, salt: this.d.salt, limits: limitsOf(s) }, recorded);
    } catch (e) { return no("the step's inputs no longer resolve: " + (e as Error).message.slice(0, 200)); }
    this.d.audit.append(`user:${byRaw.replace(/[|\x00-\x1f\x7f]/g, "_").slice(0, 60)}`, "agent.replayed", { run: runId, step: stepId, identical: r.identical, diffs: r.diffs.length });
    return { ok: true, identical: r.identical, diffs: r.diffs };
  }

  /** `ask {taint: true}`: the answerer may be the attacker (the compromised account), so the answer needs an approval to act. */
  private askTaints(wf: Workflow, askStepId: string): boolean {
    return wf.steps.some((x) => x.id === askStepId && x.type === "ask" && x.taint === true);
  }

  /** An operator withdraws an open task; a run waiting on it continues with { answered: false, cancelled: true }. */
  cancelTask(taskId: string, byRaw: string): { ok: boolean; error?: string } {
    if (!this.d.tasks) return { ok: false, error: "not_found" };
    const by = byRaw.replace(/[^A-Za-z0-9_.@-]/g, "_").slice(0, 60) || "operator";
    let resume: string | undefined, ok = false;
    this.tx(() => { const r = this.d.tasks!.cancel(taskId, by); ok = r.ok; if (r.ok) resume = this.resumeAnswered(taskId, r.run_id); });
    if (resume) this.schedule(resume);
    return ok ? { ok: true } : { ok: false, error: "not an open task" };
  }

  /** Inside a transaction: if the run is parked on `wait {task}` for this (answered) task, complete that step and requeue. */
  private resumeAnswered(taskId: string, runId: string): string | undefined {
    const run = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(runId) as Row | undefined;
    if (!run || run.status !== "waiting_timer") return undefined;
    const idx = run.cursor as number;
    const st = this.d.db.prepare("SELECT type, input_json FROM run_steps WHERE run_id=? AND idx=?").get(runId, idx) as { type: string; input_json: string } | undefined;
    if (st?.type !== "wait" || (JSON.parse(st.input_json) as { task?: string }).task !== taskId) return undefined;
    const t = this.d.tasks!.get(taskId);
    if (t?.status !== "answered" && t?.status !== "cancelled") return undefined;
    const ctx = JSON.parse(run.ctx_json as string) as RunCtx;
    const s = this.workflowOf(run).steps[idx]!;
    const out = t.status === "answered" ? { answered: true, answer: t.answer, answered_at: t.answered_at } : { answered: false, cancelled: true };
    ctx.steps[s.id] = { status: "succeeded", output: out };
    if (t.status === "answered" && this.askTaints(this.workflowOf(run), t.step_id)) ctx.taint[s.id] = idx;
    this.d.db.prepare("UPDATE run_steps SET status='succeeded', output_json=?, finished_at=? WHERE run_id=? AND idx=?").run(maskTaskLinks(JSON.stringify(out)), this.now(), runId, idx);
    this.d.db.prepare("UPDATE runs SET status='queued', cursor=?, ctx_json=?, wake_at=NULL WHERE id=?").run(idx + 1, JSON.stringify(ctx), runId);
    this.d.audit.append("engine", "run.resumed", { run: runId, step: s.id, task: taskId });
    return runId;
  }

  decide(approvalId: string, decision: "approved" | "rejected", byRaw: string, note = "", input?: unknown): { ok: boolean; error?: string; errors?: string[] } {
    const by = byRaw.replace(/[|\x00-\x1f\x7f]/g, "_").slice(0, 60) || "operator"; // goes into the audit actor field
    const a = this.d.db.prepare("SELECT * FROM approvals WHERE id=?").get(approvalId) as Row | undefined;
    if (!a) return { ok: false, error: "no such approval" };
    if (a.status !== "pending") return { ok: false, error: `already ${a.status}` };
    const run = this.d.db.prepare("SELECT * FROM runs WHERE id=?").get(a.run_id as string) as Row;
    if (run.status !== "waiting_approval") return { ok: false, error: "run is not waiting" };
    if (run.cursor !== a.step_idx) return { ok: false, error: "approval is not for the step the run is waiting on" };
    if (decision === "approved") {
      const sod = sodViolation({ separation_of_duties: this.workflowOf(run).separation_of_duties, approver: by, triggered_by: run.triggered_by as string | null, workflow_author: run.workflow_author as string | null });
      if (sod) { this.d.audit.append(`human:${by}`, "approval.refused", { approval: approvalId, run: a.run_id, reason: sod }); return { ok: false, error: sod }; }
    }
    const form = this.workflowOf(run).steps[a.step_idx as number]?.form as Schema | undefined;
    if (decision === "approved" && form) {
      // Human-entered, so untainted; validated against the form's closed schema before anything resumes.
      if (JSON.stringify(input ?? {}).length > 16_384) return { ok: false, error: "form_invalid", errors: ["input larger than 16 KB"] };
      const errors = validate(input ?? {}, { additionalProperties: false, ...form }, "input"); // closed unless the form opts out
      if (errors.length) return { ok: false, error: "form_invalid", errors };
    }
    const ctx = JSON.parse(run.ctx_json as string) as RunCtx;
    const idx = a.step_idx as number;
    const wf = this.workflowOf(run);
    const s = wf.steps[idx]!;
    // One transaction: a crash can never leave the approval decided while its run still waits (nothing could decide it again).
    // The status guard makes a concurrent second decision a no-op instead of a double resume.
    let raced = false;
    this.tx(() => {
      if (this.d.db.prepare("UPDATE approvals SET status=?, decided_by=?, decided_at=?, note=? WHERE id=? AND status='pending'").run(decision, by, this.now(), note.slice(0, 500), approvalId).changes === 0) { raced = true; return; }
      this.d.audit.append(`human:${by}`, `approval.${decision}`, { approval: approvalId, run: a.run_id, note: note.slice(0, 500) });
      if (decision === "rejected") {
        ctx.steps[s.id] = { status: "rejected" };
        this.recordStep(a.run_id as string, idx, s, "rejected", { by }, null, undefined, this.now(), []);
        this.setRun(a.run_id as string, "rejected", idx, ctx, `rejected by ${by}`);
        if (ctx.failures?.length) this.d.cases?.runFailed(a.run_id as string, endedFailed(ctx.failures));
        return;
      }
      ctx.approvals.push(idx);
      const pv = a.preview_json ? (JSON.parse(a.preview_json as string) as Preview) : undefined;
      ctx.bound = pv ? { approval: approvalId, items: Object.fromEntries(pv.items.map((i) => [i.step, i.digest])) } : undefined;
      if (a.kind === "rebind") { this.setRun(a.run_id as string, "queued", idx, ctx); return; } // re-run the changed step, now bound to what was just approved
      const out = form ? { approved_by: by, input: input ?? {} } : { approved_by: by };
      ctx.steps[s.id] = { status: "succeeded", output: out };
      this.recordStep(a.run_id as string, idx, s, "succeeded", { by }, out, undefined, this.now(), []);
      this.setRun(a.run_id as string, "queued", idx + 1, ctx);
    });
    if (raced) return { ok: false, error: "already decided" };
    if (decision === "approved") this.schedule(a.run_id as string);
    return { ok: true };
  }
}

export { canon };
