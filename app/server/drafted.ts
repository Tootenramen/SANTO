// "SANTO builds it for you" (Director, 2026-11-27, priority 3), the engine's half. ai's draftsFor() chooses templates; this
// file turns each choice into the EXACT workflow that would be turned on, shows its steps, and, when a signed-in person
// approves, turns it on. Nothing is stored until that approval, so there is no half-installed draft that could run.
// The approval is bound by a hash over what was shown: the workflow (steps, hook, id) and, for every pack it uses, the
// pack file, its settings and its egress hosts, because those decide where a request really goes. Any change refuses it.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { draftsFor } from "./ai/drafts.ts";
import type { Draft } from "./ai/drafts.ts";
import type { Shape } from "./ai/author.ts";
import { readableBy, templateFits } from "./ai/readable.ts";
import { packsUsed } from "./packs/templates.ts";
import type { Readiness, Template, TemplateCatalog } from "./packs/templates.ts";
import type { PackConfig, PackRegistry } from "./packs/packs.ts";
import type { EventScope, Workflow } from "./engine/engine.ts";
import { evalExpr } from "./engine/expr.ts";
import type { Audit } from "./store/db.ts";

export type Proposal = Draft & {
  hash: string;
  workflow_id: string;
  /** Taken verbatim from the workflow that approving would turn on. */
  trigger: Workflow["trigger"];
  steps: Workflow["steps"];
  /** Each pack it uses: where it may send, and what the pack says about itself. `description` carries labels such as
   *  "Built from public docs. Not tested against CrowdStrike.", which every screen naming the pack must show. */
  egress: { pack: string; name: string; verified: boolean; description: string; hosts: string[] }[];
  readiness: Readiness;
  /** Only when asked: of the hook's newest stored events that were read, how many this trigger would have started it for.
   *  A fact about the start condition alone. None may be right: a playbook for a rare attack should seldom start. */
  recent?: { checked: number; matched: number };
};

/** How far back "recent" looks, and how much of it is read. */
export const RECENT_EVENTS = 50;
export const RECENT_BYTES = 2_097_152;

type Deps = {
  db: DatabaseSync; audit: Audit; templates: TemplateCatalog; packs: PackRegistry;
  packConfig: (pid: string) => PackConfig | undefined;
  secretNames: () => string[];
  hookShape: (hid: string) => Shape | undefined;
  /** A stored event as a trigger reads it. */
  scopeOf: (eventId: string) => EventScope | undefined;
  readiness: (wf: { steps?: unknown }, declared: string[]) => Readiness;
  validate: (wf: unknown) => string[];
  save: (wf: Workflow, by: string) => { ok: boolean; errors: string[]; version?: number };
};

/** JSON with object keys in one order, so the hash depends on content only. */
const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`
  : JSON.stringify(v) ?? "null";

export const APPROVE_LIMIT = 20;

export function makeDrafted(d: Deps) {
  const installedOn = (hid: string) => (d.db.prepare("SELECT json_extract(json,'$.from_template.id') AS t FROM workflows WHERE json_extract(json,'$.trigger.hook')=?").all(hid) as { t: string | null }[]).flatMap((r) => (r.t ? [r.t] : []));

  /** A pack counts as connected when a person has configured it, or has set every secret it declares. */
  function connectedPacks(): string[] {
    const have = new Set(d.secretNames());
    return [...d.packs.byId.keys()].filter((id) => {
      const declared = d.packs.byId.get(id)?.secrets ?? [];
      return d.packConfig(id) !== undefined || (declared.length > 0 && declared.every((s) => have.has(s)));
    });
  }

  function freeId(tid: string): string {
    const taken = (w: string) => !!d.db.prepare("SELECT 1 FROM workflows WHERE id=?").get(w);
    let wid = tid.slice(0, 64);
    for (let n = 2; taken(wid); n++) wid = `${tid.slice(0, 58)}-${n}`;
    return wid;
  }

  /** The one place a draft's workflow is built: what is shown, tried, hashed and enabled is this object. */
  function build(t: Template, hid: string): { workflow: Workflow; hash: string; egress: Proposal["egress"] } {
    const workflow = { ...structuredClone(t.workflow), id: freeId(t.id), from_template: { id: t.id, sha256: t.sha256 }, trigger: { ...t.workflow.trigger, hook: hid } } as unknown as Workflow;
    const used = [...new Set([...packsUsed(workflow.steps), ...t.packs])].sort().map((id) => {
      const pack = d.packs.byId.get(id), pc = d.packConfig(id) ?? {};
      return { id, sha256: pack?.sha256 ?? null, config: { ...(pack?.config ?? {}), ...(pc.config ?? {}) }, egress_hosts: pc.egress_hosts ?? pack?.egress_hosts ?? [] };
    });
    const hash = createHash("sha256").update(stable({ workflow, packs: used })).digest("hex");
    const egress = used.map((u) => {
      const pack = d.packs.byId.get(u.id);
      return { pack: u.id, name: pack?.name ?? u.id, verified: pack?.verified === true, description: pack?.description ?? "", hosts: u.egress_hosts };
    });
    return { workflow, hash, egress };
  }

  /** The hook's newest stored events as triggers read them. One too large for what is left is passed over, not cut. */
  function recentEvents(hid: string): EventScope[] {
    const found = d.db.prepare("SELECT id, length(body) AS bytes FROM events WHERE hook_id=? ORDER BY seq DESC LIMIT ?").all(hid, RECENT_EVENTS) as { id: string; bytes: number }[];
    let left = RECENT_BYTES;
    return found.filter((e) => e.bytes <= left && (left -= e.bytes, true)).map((e) => d.scopeOf(e.id)!);
  }

  /** The engine's own test of a trigger (server/engine/engine.ts onEvent): one that cannot be evaluated starts nothing. */
  function starts(when: string | undefined, event: EventScope): boolean {
    if (!when) return true;
    try { return !!evalExpr(when, { scope: { event }, refs: new Set(), secretsOk: false }); } catch { return false; }
  }

  /** What SANTO proposes for one hook. `picked`: packs the person says they are connecting, before any key is set.
   *  `recent` adds each draft's count over stored events: asked for, so the ordinary answer does not change with each one. */
  function list(hid: string, picked: string[] = [], limit?: number, o: { recent?: boolean } = {}) {
    const shape = d.hookShape(hid);
    if (!shape) return undefined;
    const connected = [...new Set([...connectedPacks(), ...picked.filter((p) => d.packs.byId.has(p))])].sort();
    const r = draftsFor({ templates: d.templates.list(), connected, shape, installed: installedOn(hid), limit, action: (ref) => d.packs.action(ref)?.action });
    const stored = o.recent && r.drafts.length ? recentEvents(hid) : [];
    const drafts: Proposal[] = r.drafts.map((x) => {
      const t = d.templates.get(x.template_id)!;
      const b = build(t, hid);
      const recent = o.recent ? { checked: stored.length, matched: stored.filter((e) => starts(b.workflow.trigger.when, e)).length } : undefined;
      return { ...x, hash: b.hash, workflow_id: b.workflow.id, trigger: b.workflow.trigger, steps: b.workflow.steps, egress: b.egress, readiness: d.readiness(b.workflow, t.packs), ...(recent ? { recent } : {}) };
    });
    // APP-15, "a new tool arrives": what the field names and types sent so far allow. No event is opened.
    const events_seen = (d.db.prepare("SELECT COUNT(*) AS n FROM (SELECT 1 FROM events WHERE hook_id=? LIMIT 1000)").get(hid) as { n: number }).n;
    const coverage = { events_seen, readable: readableBy(shape), loose_templates: templateFits(shape, d.templates.list()).loose };
    return { hook: hid, connected, drafts, not_shown: r.not_shown, summary: r.summary, coverage };
  }

  /** The proposal for one named template on one hook, listed or not: for a dry run. */
  function one(hid: string, tid: string) {
    const t = d.templates.get(tid);
    return t && d.hookShape(hid) ? { template: t, ...build(t, hid) } : undefined;
  }

  /**
   * Turn on exactly what a person saw. All or nothing: every named draft is rebuilt and compared first, and one that changed,
   * is already there, is invalid or is not ready refuses the whole request with nothing turned on. The caller must have
   * established that `by` is a signed-in person.
   */
  function approve(hid: string, wanted: unknown, by: string) {
    const named = Array.isArray(wanted) ? wanted as ({ template_id?: unknown; hash?: unknown } | null)[] : [];
    if (!named.length || named.length > APPROVE_LIMIT || named.some((w) => !w || typeof w.template_id !== "string" || typeof w.hash !== "string")) return { ok: false as const, status: 422, error: "invalid", detail: `drafts must be 1..${APPROVE_LIMIT} of {template_id, hash}` };
    const items = named as { template_id: string; hash: string }[];
    if (new Set(items.map((w) => w.template_id)).size !== items.length) return { ok: false as const, status: 422, error: "invalid", detail: "a template is named twice" };
    if (!d.hookShape(hid)) return { ok: false as const, status: 404, error: "no_such_hook" };
    const there = new Set(installedOn(hid));
    const refused: { template_id: string; reason: "unknown_template" | "already_installed" | "changed" | "invalid" | "not_ready"; problems?: string[] }[] = [];
    const ready: { template: Template; workflow: Workflow; hash: string }[] = [];
    const ids = new Set<string>(); // ids are chosen before anything is saved: two alike would have one silently replace the other
    for (const w of items) {
      const t = d.templates.get(w.template_id);
      if (!t) { refused.push({ template_id: w.template_id.slice(0, 64), reason: "unknown_template" }); continue; }
      if (there.has(t.id)) { refused.push({ template_id: t.id, reason: "already_installed" }); continue; }
      const b = build(t, hid);
      if (b.hash !== w.hash) { refused.push({ template_id: t.id, reason: "changed" }); continue; }
      const errors = d.validate(b.workflow);
      if (errors.length) { refused.push({ template_id: t.id, reason: "invalid", problems: errors }); continue; }
      const rd = d.readiness(b.workflow, t.packs);
      if (!rd.ready) { refused.push({ template_id: t.id, reason: "not_ready", problems: rd.problems }); continue; }
      if (ids.has(b.workflow.id)) { refused.push({ template_id: t.id, reason: "invalid", problems: [`two of these drafts would be saved as "${b.workflow.id}": approve them one at a time`] }); continue; }
      ids.add(b.workflow.id);
      ready.push({ template: t, workflow: b.workflow, hash: b.hash });
    }
    if (refused.length) {
      d.audit.append(`user:${by}`, "drafts.refused", { hook: hid, refused: refused.map((r) => ({ template: r.template_id, reason: r.reason })) });
      return { ok: false as const, status: 409, error: "refused", refused };
    }
    // Synchronous from the comparison above to the end: nothing can change in between.
    const enabled: { template_id: string; workflow_id: string; version: number }[] = [];
    d.db.exec("BEGIN IMMEDIATE");
    try {
      for (const x of ready) {
        const saved = d.save(x.workflow, by);
        if (!saved.ok) throw new Error(`draft ${x.template.id} did not save: ${saved.errors.join("; ")}`);
        d.db.prepare("UPDATE workflows SET enabled=1 WHERE id=?").run(x.workflow.id);
        d.audit.append(`user:${by}`, "draft.approved", { hook: hid, template: x.template.id, template_sha256: x.template.sha256, workflow: x.workflow.id, version: saved.version, hash: x.hash });
        enabled.push({ template_id: x.template.id, workflow_id: x.workflow.id, version: saved.version! });
      }
      d.db.exec("COMMIT");
    } catch (e) { d.db.exec("ROLLBACK"); throw e; }
    return { ok: true as const, enabled };
  }

  return { list, one, approve, connectedPacks };
}
