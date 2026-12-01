// AI-6 run explainer. "Why did this run / not run / fail?" answered DETERMINISTICALLY from the recorded run, its pinned
// workflow and the event: no model, so the answer is reproducible and cannot be talked into anything. Every line cites
// what it is based on (step:<id>, event.<path>, approval:<id>). A model may later rephrase it; it may not change it.
import type { DatabaseSync } from "node:sqlite";
import { evalExpr } from "../engine/expr.ts";
import { oneLine } from "./harden.ts";

export type WfStep = { id: string; type: string; when?: string; [k: string]: unknown };
export type Wf = { id: string; name?: string; trigger: { hook: string; when?: string }; steps: WfStep[] };
export type StepRow = { idx: number; step_id: string; type: string; status: string; error: string | null; output_json?: string | null; input_json?: string | null };
export type RunRow = { id: string; status: string; error: string | null; cursor: number; wake_at?: number | null; checked_by?: string | null; checked_at?: number | null };
export type ApprovalRow = { id: string; step_idx: number; status: string; decided_by: string | null; note?: string | null };
export type Line = { step?: string; text: string; cites: string[] };
export type Why = { headline: string; lines: Line[]; fixes: string[] };

const PATH = /\b(event|steps|vars)((?:\.[A-Za-z_][A-Za-z0-9_-]*|\[\d+\]|\[(?:"[^"]*"|'[^']*')\])+)/g;
const show = (v: unknown) => { const s = v === undefined ? "missing" : JSON.stringify(v); return s.length > 80 ? `${s.slice(0, 77)}...` : s; };

/** The value of each event/steps/vars path an expression reads, so "it was false" comes with "because x was y". */
export function fieldsOf(expr: string, scope: Record<string, unknown>): { path: string; value: unknown }[] {
  const out: { path: string; value: unknown }[] = [];
  for (const m of expr.matchAll(PATH)) {
    const path = m[0];
    if (out.some((o) => o.path === path)) continue;
    let value: unknown;
    try { value = evalExpr(path, { scope, refs: new Set(), secretsOk: false }); } catch { value = undefined; }
    out.push({ path, value });
    if (out.length >= 8) break;
  }
  return out;
}

function evalSafe(expr: string, scope: Record<string, unknown>): { value?: unknown; error?: string } {
  try { return { value: evalExpr(expr, { scope, refs: new Set(), secretsOk: false }) }; } catch (e) { return { error: (e as Error).message }; }
}

/** Why a workflow did or did not start for an event. */
export function explainTrigger(wf: Wf, event: { id: string; hook: string; [k: string]: unknown }, enabled = true): Why {
  const cites = [`workflow:${wf.id}`, `event:${event.id}`];
  if (!enabled) return { headline: `Not started: workflow "${wf.id}" is disabled.`, lines: [{ text: "Disabled workflows ignore every event.", cites }], fixes: [`Enable workflow "${wf.id}".`] };
  if (wf.trigger.hook !== "*" && wf.trigger.hook !== event.hook) {
    return { headline: `Not started: the event came from hook ${event.hook}, the workflow listens to ${wf.trigger.hook}.`, lines: [{ text: `trigger.hook is "${wf.trigger.hook}"; event.hook is "${event.hook}".`, cites }], fixes: [`Point trigger.hook at ${event.hook}, or use "*" for every hook.`] };
  }
  if (!wf.trigger.when) return { headline: "Started: the hook matches and there is no trigger condition.", lines: [{ text: `trigger.hook matches ${event.hook}.`, cites }], fixes: [] };
  const scope = { event };
  const r = evalSafe(wf.trigger.when, scope);
  const fields = fieldsOf(wf.trigger.when, scope);
  const because = fields.map((f) => `${f.path} = ${show(f.value)}`).join(", ");
  const fcites = [...cites, ...fields.map((f) => f.path)];
  if (r.error) return { headline: `Not started: trigger.when could not be evaluated (${r.error}).`, lines: [{ text: `trigger.when: ${wf.trigger.when}`, cites: fcites }], fixes: ["Fix the trigger condition; the expression error is above."] };
  if (!r.value) {
    const missing = fields.filter((f) => f.value === undefined).map((f) => f.path);
    return { headline: `Not started: trigger.when was false${because ? ` (${because})` : ""}.`, lines: [{ text: `trigger.when: ${wf.trigger.when}`, cites: fcites }],
      fixes: missing.length ? [`${missing.join(", ")} ${missing.length > 1 ? "are" : "is"} missing from this event: check the field name against the hook's learned shape.`] : [] };
  }
  return { headline: `Started: trigger.when was true${because ? ` (${because})` : ""}.`, lines: [{ text: `trigger.when: ${wf.trigger.when}`, cites: fcites }], fixes: [] };
}

/** A loop's or a parallel step's error names the call that failed ("item 3: ...", or the branch's id) ahead of what went
 *  wrong with it. */
function inside(err: string, s: WfStep): { at: string; rest: string; call: WfStep } | undefined {
  const m = /^([^:\n]+): ([\s\S]*)$/.exec(err);
  if (!m) return undefined;
  const call = s.type === "foreach" && /^item \d+$/.test(m[1]!) ? (s.do as WfStep | undefined)
    : s.type === "parallel" ? (s.branches as WfStep[] | undefined)?.find((b) => b.id === m[1]) : undefined;
  return call ? { at: m[1]!, rest: m[2]!, call } : undefined;
}

function failure(err: string, s: WfStep, idx: number, wf: Wf): { text: string; fix?: string } {
  const within = inside(err, s);
  const said = within?.rest ?? err, call = within?.call ?? s;
  const aiBefore = wf.steps.slice(0, idx).filter((x) => x.type === "ai" || x.type === "agent").map((x) => x.id);
  const rules: [RegExp, (m: RegExpMatchArray) => { text: string; fix?: string }][] = [
    [/tainted_input_requires_approval/, () => ({ text: `uses values derived from AI output${aiBefore.length ? ` (step ${aiBefore.join(", ")})` : ""} with no human approval after the AI step.`, fix: `Insert an approval step after "${aiBefore.at(-1) ?? "the AI step"}" and before "${s.id}" so a human sees what will be sent.` })],
    [/action_requires_approval: "([^"]+)"/, (m) => ({ text: `calls ${m[1]}, which requires a human approval earlier in the run.`, fix: `Add an approval step before "${s.id}".` })],
    [/unknown_action: no loaded pack provides "([^"]+)"/, (m) => ({ text: `calls ${m[1]}, but no loaded pack provides it (the run fails closed).`, fix: `Install or fix the pack that provides ${m[1]}, then replay the event.` })],
    [/egress_blocked \(([^)]+)\): ([^\[]+)/, (m) => ({ text: `was blocked by the egress policy (${m[1]}): ${m[2]!.trim()}.`, fix: "If the destination is legitimate, add its host to the pack's egress hosts or the workflow's egress.allow." })],
    // A 5xx does not say the call did nothing, so only a read is advised to try again without looking first.
    [/^http (\d{3})$/, (m) => ({ text: `got HTTP ${m[1]} from the target.`, fix: Number(m[1]) >= 500 ? (mayChange(call) ? "The target failed. If this call changes something, it may still have taken effect: check there before you send it again." : "The target failed: retry later or add retries.") : "Check the URL, method and credentials; set allow_failure if this status is expected." })],
    [/^input_invalid: (.*)/, (m) => ({ text: `sent input the pack rejected: ${m[1]}.`, fix: "Fix the step's input mapping to match the pack's input schema." })],
    [/^changed_midway: /, () => ({ text: "stopped: a request changed after it was approved, after some of its calls had gone out. Nothing more was sent, and approval was not asked again, because approving would run the step from the start and send those calls twice." })],
    [/^ai_output_invalid/, () => ({ text: "got a model reply without the required keys.", fix: "Use an output schema with a repair attempt, or loosen expect_keys." })],
    [/^agent_tools_invalid: (.*)/, (m) => ({ text: `declared tools that cannot be used: ${m[1]}.` , fix: "Fix the agent's tool list (read tools must be GET or read-only and not approval-gated)." })],
    // The engine reports a refused secret and a moved address as expression errors too; the field names are not what is
    // wrong with those, so they come before the general rule.
    [/^expression: secret (\w+) is not available to (workflow|pack) ([\w.-]+)/, (m) => ({ text: `could not use the secret ${m[1]}: its limit does not include ${m[2]} "${m[3]}".`, fix: `If this ${m[2]} should have it, an admin can add it under Settings, Secrets, Limit on ${m[1]}.` })],
    [/^expression: unknown secret (\w+)(?: \(set it for pack ([\w.-]+)\))?/, (m) => ({ text: `uses the secret ${m[1]}${m[2] ? `, which pack "${m[2]}" needs` : ""}, and no secret has that name.`, fix: `Add the secret ${m[1]} under Settings, or correct the name.` })],
    [/^expression: pack ([\w.-]+) did not declare secret (\w+)/, (m) => ({ text: `uses a pack that asks for the secret ${m[2]} without declaring it.`, fix: `Fix pack "${m[1]}": list ${m[2]} among the secrets it declares.` })],
    [/^expression: url: (\{\{[\s\S]{0,300}?\}\}) would send the request to a different address/, (m) => ({ text: `sent nothing: what ${m[1]} put into the web address would have changed where the request goes.`, fix: `Look at what the event sent for ${m[1]}: in the path it was empty, "." or "..", or held "?" or "#".` })],
    [/^expression: (.*)/,(m) => ({ text: `has a template or condition error: ${m[1]}.`, fix: "Fix the expression; check field names against the hook's learned shape." })],
    [/run deadline exceeded/, () => ({ text: "ran past the run deadline.", fix: "Split the workflow or lower timeouts." })],
  ];
  for (const [re, f] of rules) {
    const m = said.match(re);
    if (!m) continue;
    const known = f(m);
    return within ? { ...known, text: `${within.at}: ${known.text}` } : known;
  }
  return { text: `failed: ${err.slice(0, 300)}.` };
}

const mayChange = (s: WfStep) => s.type === "action" || (s.type === "http" && !/^(get|head)$/i.test(String(s.method ?? "GET")));

const SENDS = new Set(["http", "action", "table_upsert", "table_delete", "run_workflow", "foreach", "parallel"]);
/** A failed loop or parallel step does not list the calls that passed, so say that they may have gone out. Silent when
 *  none can have: the item list itself was refused, nothing inside sends, or the record is not marked as partial. */
function partway(s: WfStep, r: StepRow): string {
  if ((s.type !== "foreach" && s.type !== "parallel") || /^foreach(_limit)?:/.test(r.error ?? "")) return "";
  let kept: { partway?: unknown } | null = null;
  try { kept = JSON.parse(r.input_json ?? "null"); } catch { kept = null; }
  if (kept && kept.partway !== true) return "";
  const inner = ((s.type === "foreach" ? [s.do] : s.branches) ?? [undefined]) as ({ type?: string } | undefined)[];
  if (inner.every((d) => d?.type && !SENDS.has(d.type))) return "";
  return `Calls it made before it failed may have reached the other system, and ${kept ? "not all of them are" : "they are not"} listed here.`;
}

const CUT_OFF = "was cut off: the server stopped while this step ran. It may or may not have taken effect, and SANTO did not try it again.";

type CallNote = { action?: unknown; pack_sha256?: unknown; confirmed?: unknown; clipped?: unknown };
/** What the engine marked on the calls of a step that finished or failed: the replies that did not confirm the change, and the text cut to
 *  fit a service's limit. Read as the console reads them: the step's own record or its list of calls, and only entries
 *  with a pack digest, so a step that merely records a sender's fields cannot claim either. */
export function marked(inputJson: string | null | undefined): { unconfirmed: string[]; cut: string[] } {
  let rec: (CallNote & { requests?: unknown }) | null = null;
  try { rec = JSON.parse(inputJson ?? "null"); } catch { rec = null; }
  const calls = ([rec, ...(Array.isArray(rec?.requests) ? rec.requests : [])] as (CallNote | null)[]).filter((x): x is CallNote => !!x && typeof x.pack_sha256 === "string");
  return {
    unconfirmed: [...new Set(calls.filter((x) => x.confirmed === false).map((x) => String(x.action)))],
    cut: [...new Set(calls.flatMap((x) => (Array.isArray(x.clipped) && x.clipped.length ? [`${x.clipped.map(String).join(", ")} (${String(x.action)})`] : [])))],
  };
}

/** The sentences for the marks on a step's record. */
function markWords(m: { unconfirmed: string[]; cut: string[] }): string {
  return (m.unconfirmed.length ? ` The reply to ${m.unconfirmed.join(", ")} does not show that the service accepted the change.` : "")
    + (m.cut.length ? ` Cut to fit the service's length limit: ${m.cut.join("; ")}.` : "");
}

/** Why a run ended (or is waiting) the way it did, step by step. */
export function explainRun(a: { run: RunRow; wf: Wf; steps: StepRow[]; approvals?: ApprovalRow[]; scope?: Record<string, unknown> }): Why {
  const { run, wf } = a;
  const rows = new Map(a.steps.map((r) => [r.idx, r]));
  const lines: Line[] = [], fixes: string[] = [];
  let skipped = 0;
  const unsureSteps: string[] = [], wentOn: string[] = [];
  // A person recorded that they looked in the other system: do not ask for that again. What the record showed stays said.
  const check = (words: string) => { if (run.checked_at == null) fixes.push(words); };
  const checkReply = (calls: string[], id: string) => { if (calls.length) check(`Check in the other system whether ${calls.join(", ")} happened (step "${id}").`); };
  wf.steps.forEach((s, idx) => {
    const r = rows.get(idx);
    const c = [`step:${s.id}`];
    if (!r) return;
    if (r.status === "skipped") {
      skipped++;
      const fields = s.when && a.scope ? fieldsOf(s.when, a.scope) : [];
      lines.push({ step: s.id, text: `Skipped "${s.id}": its condition \`${s.when ?? ""}\` was false${fields.length ? ` (${fields.map((f) => `${f.path} = ${show(f.value)}`).join(", ")})` : ""}.`, cites: [...c, ...fields.map((f) => f.path)] });
    } else if (r.status === "failed") {
      const f = failure(r.error ?? "", s, idx, wf);
      const m = marked(r.input_json), unlisted = partway(s, r);
      lines.push({ step: s.id, text: `"${s.id}" (${s.type}) ${f.text}${markWords(m)}${unlisted ? ` ${unlisted}` : ""}${s.continue_on_error ? " The workflow continued (continue_on_error)." : ""}`, cites: c });
      checkReply(m.unconfirmed, s.id);
      if (unlisted) check(`Check in the other system what "${s.id}" sent before you run any of this again.`);
      if (f.fix) fixes.push(f.fix);
      // Where the run stopped here, the headline already quotes this line.
      if (!(run.status === "failed" && idx === run.cursor)) {
        wentOn.push(`"${s.id}"`);
        if (m.unconfirmed.length) unsureSteps.push(`"${s.id}"`);
      }
    } else if (r.status === "interrupted") {
      lines.push({ step: s.id, text: `"${s.id}" (${s.type}) ${CUT_OFF}`, cites: c });
      check(`Check whether "${s.id}" took effect, in the system it acts on, before you run any of this again.`);
    } else if (r.status === "waiting_approval") {
      lines.push({ step: s.id, text: `Waiting at "${s.id}" for a human decision.`, cites: c });
    } else if (r.status === "rejected") {
      const ap = a.approvals?.find((x) => x.step_idx === idx);
      lines.push({ step: s.id, text: `A human rejected "${s.id}"${ap?.decided_by ? ` (${ap.decided_by}${ap.note ? `: ${ap.note.slice(0, 120)}` : ""})` : ""}; nothing after it ran.`, cites: ap ? [...c, `approval:${ap.id}`] : c });
    } else if (r.status === "succeeded") {
      let out: Record<string, unknown> = {};
      try { out = JSON.parse(r.output_json ?? "null") ?? {}; } catch { out = {}; }
      const detail = s.type === "ai" ? ` (model output is untrusted${(out.json as { severity?: string } | undefined)?.severity ? `; severity ${(out.json as { severity: string }).severity}` : ""})`
        : s.type === "agent" && out.truncated === true && !out.status ? " (its record was too large to keep, so its conclusion is not here)"
        : s.type === "agent" ? ` (${String(out.status ?? "")}${(out.final as { verdict?: string } | undefined)?.verdict ? `, verdict ${(out.final as { verdict: string }).verdict}` : ""}${Array.isArray(out.proposed_actions) && out.proposed_actions.length ? `, ${out.proposed_actions.length} action(s) proposed for approval` : ""}${out.escalate ? ", escalated to a human" : ""})`
        : s.type === "http" && typeof out.status === "number" ? ` (HTTP ${out.status})`
        : s.type === "approval" && out.approved_by ? ` (approved by ${String(out.approved_by)})`
        : s.type === "case" && out.case_id ? ` (case ${String(out.case_id)})` : "";
      const m = marked(r.input_json);
      lines.push({ step: s.id, text: `Ran "${s.id}" (${s.type})${detail}.${markWords(m)}`, cites: c });
      if (m.unconfirmed.length) unsureSteps.push(`"${s.id}"`);
      checkReply(m.unconfirmed, s.id);
    }
  });
  const at = wf.steps[run.cursor]?.id;
  const state =
    run.status === "succeeded" ? `Succeeded: ${wf.steps.length - skipped} of ${wf.steps.length} steps ran${skipped ? `, ${skipped} skipped by their conditions` : ""}.`
    : run.status === "failed" && rows.get(run.cursor)?.status === "interrupted" ? `Cut off at "${at ?? "?"}": ${CUT_OFF.replace(/^was cut off: the/, "the")}`
    : run.status === "failed" ? `Failed at "${at ?? "?"}": ${lines.find((l) => l.step === at)?.text.replace(/^"[^"]+" \([^)]+\) /, "") ?? run.error ?? "unknown error"}`
    : run.status === "rejected" ? `Stopped: a human rejected the approval at "${at ?? "?"}".`
    : run.status === "waiting_approval" ? `Waiting for a human approval at "${at ?? "?"}".`
    : run.status === "waiting" ? `Sleeping at "${at ?? "?"}"${run.wake_at ? ` until ${new Date(run.wake_at).toISOString()}` : ""}.`
    : `${run.status[0]!.toUpperCase()}${run.status.slice(1)}: ${at ? `next step "${at}"` : "no step yet"}.`;
  // The console shows the headline on its own, so a run with a failed step or an unconfirmed call must not read as a plain success there.
  const past = wentOn.length ? ` Failed, and the run went on: ${wentOn.join(", ")}.` : "";
  const headline = unsureSteps.length ? `${state}${past} Not confirmed by the reply: ${unsureSteps.join(", ")}.` : `${state}${past}`;
  if (run.checked_at == null) return { headline, lines, fixes };
  const who = oneLine(String(run.checked_by ?? "someone")).slice(0, 60);
  lines.push({ text: `${who} recorded at ${new Date(run.checked_at).toISOString()} that they checked this run. SANTO did not verify what they found.`, cites: [`run:${run.id}`] });
  return { headline: `${headline} ${who} recorded that they checked this run.`, lines, fixes };
}

/** Load everything for one run from the store and explain it. Uses the workflow version pinned on the run. */
export function explainRunFromDb(db: DatabaseSync, runId: string): Why | undefined {
  const run = db.prepare("SELECT id, status, error, cursor, wake_at, checked_by, checked_at, wf_json, workflow_id, ctx_json FROM runs WHERE id=?").get(runId) as (RunRow & { wf_json: string | null; workflow_id: string; ctx_json: string }) | undefined;
  if (!run) return undefined;
  const wfJson = run.wf_json ?? (db.prepare("SELECT json FROM workflows WHERE id=?").get(run.workflow_id) as { json: string } | undefined)?.json;
  if (!wfJson) return undefined;
  const steps = db.prepare("SELECT idx, step_id, type, status, error, input_json, output_json FROM run_steps WHERE run_id=? ORDER BY idx").all(runId) as StepRow[];
  const approvals = db.prepare("SELECT id, step_idx, status, decided_by, note FROM approvals WHERE run_id=?").all(runId) as ApprovalRow[];
  let scope: Record<string, unknown> | undefined;
  try { const c = JSON.parse(run.ctx_json) as { event: unknown; steps: unknown; vars: unknown }; scope = { event: c.event, steps: c.steps, vars: c.vars }; } catch { scope = undefined; }
  return explainRun({ run, wf: JSON.parse(wfJson) as Wf, steps, approvals, scope });
}
