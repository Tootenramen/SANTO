// "SANTO builds it for you" (Director, 2026-11-27, priority 3), the choosing half: given what a person connected, which
// templates should be drafted for them, with no playbook writing. Two kinds of evidence, never mixed up:
//   connected - the template calls a pack the person connected. This works on an empty install.
//   fields    - the source has sent every field the template's trigger names (templateFits, readable.ts). A shape holds
//               field names, not values, so this never says the template would fire.
// No model is called. Nothing is installed, enabled or sent: the caller installs a draft through the normal template
// install, which saves it DISABLED, and enabling stays a person's act behind the readiness check.
import { templateFits } from "./readable.ts";
import type { TemplateFields } from "./readable.ts";
import type { Shape } from "./author.ts";

export type DraftSource = TemplateFields & { packs?: string[]; secrets?: string[]; fixtures?: { name: string }[]; sha256?: string };

/** One action a drafted workflow can reach, and whether its PACK demands a person's approval for it. */
export type DraftCall = { action: string; known: boolean; requires_approval: boolean };

export type Draft = {
  template_id: string;
  /** The catalogue's hash of the template file this draft was read from: a changed template is not the one shown. It is
   *  not a hash of what gets enabled; only the caller, who builds that workflow, can bind an approval to it. */
  template_sha256: string;
  title: string;
  because: { connected: string[]; fields: string[] };
  /** Fields the trigger names that this source has not sent yet. Not empty: do not say it will fire on this source. */
  trigger_never_seen: string[];
  /** Packs the template also needs that the person has not connected. */
  also_needs: string[];
  /** Settings of the template's own (an address of your ticket system, say) that must be set before it can be turned on,
   *  whatever tools are connected. */
  settings: string[];
  calls: DraftCall[];
  /** Ids of the workflow's own web request steps. These send something too, and no pack decides whether they wait. */
  web_requests: string[];
  /** Other workflows this one starts. What those do is not listed here. */
  runs_workflows: string[];
  /** The workflow holds at least one approval step. It does not say which calls come after it. */
  has_approval_step: boolean;
  /** The template's own sample events, for the dry run that makes no real call. */
  samples: string[];
};

export type Drafts = {
  drafts: Draft[];
  /** Candidates left out by the limit, so a screen never reads as "these are all of them". */
  not_shown: number;
  summary: string[];
};

export const DRAFT_LIMIT = 5;

const BODY_REF = /\bevent\.body((?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d{1,4}\])+)/g;
const triggerFields = (when: unknown) => [...new Set([...String(typeof when === "string" ? when : "").matchAll(BODY_REF)].map((m) => `$${m[1]!.replace(/\[\d+\]/g, "[]")}`))];

type Walk = { calls: Set<string>; web: Set<string>; runs: Set<string>; approval: boolean };
/** Every action a workflow can reach, wherever it can hide (loops, branches, agent tools). */
function walk(steps: unknown, out: Walk, depth = 0): Walk {
  if (depth > 8 || !Array.isArray(steps)) return out;
  for (const s of steps as Record<string, unknown>[]) {
    if (!s || typeof s !== "object") continue;
    if (s.type === "approval") out.approval = true;
    if (s.type === "http") out.web.add(String(s.id));
    if (s.type === "run_workflow") out.runs.add(String(s.workflow));
    if (s.type === "action" && typeof s.action === "string") out.calls.add(s.action);
    if (s.type === "agent" && Array.isArray(s.tools)) for (const t of s.tools) if (typeof t === "string" && t.includes(".")) out.calls.add(t);
    // A looped step has no id of its own: it runs under the loop's (engine validation sets it).
    if (s.do) walk([{ ...(s.do as object), id: s.id }], out, depth + 1);
    if (s.branches) walk(s.branches, out, depth + 1);
  }
  return out;
}

export function draftsFor(o: {
  templates: DraftSource[];
  /** Ids of the packs the person connected. */
  connected?: string[];
  /** The hook's learned shape, when it has received anything. */
  shape?: Shape;
  /** The pack's own definition of an action. */
  action: (ref: string) => { requires_approval?: boolean } | undefined;
  /** Template ids that already have a workflow: they are not drafted twice. */
  installed?: string[];
  limit?: number;
}): Drafts {
  const connected = new Set(o.connected ?? []);
  const shape = o.shape ?? {};
  const learned = Object.keys(shape).length > 0;
  const fits = new Map(learned ? templateFits(shape, o.templates).fits.map((f) => [f.id, f]) : []);
  const done = new Set(o.installed ?? []);
  const found: { draft: Draft; share: number }[] = [];
  let already = 0;
  for (const t of o.templates) {
    const w = walk(t.workflow.steps, { calls: new Set(), web: new Set(), runs: new Set(), approval: false });
    const uses = [...new Set([...(t.packs ?? []), ...[...w.calls].map((c) => c.split(".")[0]!)])];
    const mine = uses.filter((p) => connected.has(p)).sort();
    const fit = fits.get(t.id);
    if (!mine.length && !fit) continue;
    if (done.has(t.id)) { already++; continue; }
    const calls = [...w.calls].sort().map((action) => {
      const def = o.action(action);
      return { action, known: !!def, requires_approval: def?.requires_approval === true };
    });
    found.push({
      share: fit ? fit.seen.length / (fit.seen.length + fit.missing.length) : 0,
      draft: {
        template_id: t.id, template_sha256: t.sha256 ?? "", title: t.title,
        because: { connected: mine, fields: fit ? fit.seen : [] },
        trigger_never_seen: learned ? triggerFields(t.workflow.trigger?.when).filter((p) => !Object.hasOwn(shape, p)) : [],
        also_needs: uses.filter((p) => !connected.has(p)).sort(), settings: [...(t.secrets ?? [])].sort(),
        calls, web_requests: [...w.web], runs_workflows: [...w.runs], has_approval_step: w.approval,
        samples: (t.fixtures ?? []).map((f) => f.name),
      },
    });
  }
  // What needs no further tool comes first; then what this source's fields support; then what needs no setting of its own.
  const rank = (d: Draft) => [d.also_needs.length ? 1 : 0, d.because.fields.length ? 0 : 1, d.settings.length ? 1 : 0, d.because.connected.length ? 0 : 1, d.also_needs.length];
  found.sort((a, b) => {
    const x = rank(a.draft), y = rank(b.draft);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
    return b.share - a.share || a.draft.template_id.localeCompare(b.draft.template_id);
  });
  const limit = Math.max(1, Math.min(Number.isFinite(o.limit) ? o.limit! : DRAFT_LIMIT, 20));
  const drafts = found.slice(0, limit).map((f) => f.draft);
  const not_shown = found.length - drafts.length;

  const summary: string[] = [];
  if (!drafts.length && already) summary.push("Every template that fits already has a workflow. Nothing new was drafted.");
  else if (!drafts.length) summary.push(connected.size || learned ? "No template fits what is connected. Nothing was drafted." : "Nothing is connected and no event has arrived, so there is nothing to draft from.");
  else {
    summary.push(`${drafts.length} ${drafts.length === 1 ? "automation is" : "automations are"} proposed. None is on: each stays off until a person turns it on.`);
    const alone = drafts.filter((d) => !d.also_needs.length).length;
    if (alone < drafts.length) summary.push(`${drafts.length - alone} of them also ${drafts.length - alone === 1 ? "needs" : "need"} a tool that is not connected.`);
    const set = drafts.filter((d) => d.settings.length).length;
    if (set) summary.push(`${set} of them ${set === 1 ? "needs a setting filled in before it" : "need a setting filled in before they"} can be turned on.`);
    if (!learned) summary.push("No event has arrived yet, so these were chosen by the connected tool alone. Try them on their sample events.");
    else if (drafts.some((d) => d.trigger_never_seen.length)) summary.push("Some start on fields this source has not sent. They may never run on its events.");
    if (not_shown) summary.push(`${not_shown} more ${not_shown === 1 ? "template matched and is" : "templates matched and are"} in the gallery.`);
  }
  return { drafts, not_shown, summary };
}
