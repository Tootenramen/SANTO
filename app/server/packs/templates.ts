// Template catalogue (PAR-3 files in templates/*.json, format in templates/README.md) and the readiness check behind install
// and enable (PAR-11). A template is DATA: installing one binds its workflow to a hook and saves it DISABLED; enabling any
// workflow is refused while a pack it calls is missing or a secret it (or its packs) needs is unset.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { PackRegistry } from "./packs.ts";

export type Fixture = { name: string; event: unknown; decisions?: string[]; expect?: unknown; mocks?: unknown };
export type Template = {
  id: string; title: string; summary: string; category: string; tags: string[]; attack: string[]; secrets: string[]; egress_hosts: string[];
  packs: string[]; lab: string[]; workflow: { id: string; name: string; trigger: { hook: string; when?: string }; steps: unknown[]; [k: string]: unknown };
  fixtures: Fixture[]; sha256: string;
};

const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const strs = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Shape problems with one template file (the gallery test checks semantics: secrets used, egress, fixtures' outcomes). */
export function checkTemplate(t: unknown, file: string): string[] {
  const x = t as Template;
  if (!x || typeof x !== "object" || Array.isArray(x)) return ["template must be an object"];
  const e: string[] = [];
  if (typeof x.id !== "string" || !ID_RE.test(x.id) || `${x.id}.json` !== file) e.push("id must match the file name ([a-z0-9-])");
  for (const k of ["title", "summary", "category"] as const) if (typeof x[k] !== "string" || !x[k]) e.push(`${k} required`);
  for (const k of ["tags", "secrets", "egress_hosts", "lab"] as const) if (!strs(x[k])) e.push(`${k} must be an array of strings`);
  for (const k of ["packs", "attack"] as const) if (x[k] !== undefined && !strs(x[k])) e.push(`${k} must be an array of strings`);
  if (!x.workflow || typeof x.workflow !== "object" || !x.workflow.trigger || x.workflow.trigger.hook !== "$HOOK") e.push('workflow.trigger.hook must be "$HOOK"');
  if (!Array.isArray(x.fixtures) || x.fixtures.some((f) => !f || typeof f.name !== "string")) e.push("fixtures must be an array of { name, event }");
  return e;
}

export class TemplateCatalog {
  dir: string;
  byId = new Map<string, Template>();
  errors: { file: string; errors: string[] }[] = [];
  constructor(dir: string) { this.dir = dir; this.reload(); }
  reload() {
    this.byId = new Map(); this.errors = [];
    if (!existsSync(this.dir)) return;
    for (const f of readdirSync(this.dir).filter((n) => n.endsWith(".json")).sort()) {
      const raw = readFileSync(join(this.dir, f));
      let t: Template;
      try { t = JSON.parse(raw.toString("utf8")) as Template; } catch (err) { this.errors.push({ file: f, errors: [`bad json: ${(err as Error).message}`] }); continue; }
      const errs = checkTemplate(t, f);
      if (errs.length) { this.errors.push({ file: f, errors: errs }); continue; }
      this.byId.set(t.id, { ...t, packs: t.packs ?? [], attack: t.attack ?? [], sha256: createHash("sha256").update(raw).digest("hex") });
    }
  }
  list(): Template[] { return [...this.byId.values()]; }
  get(id: string): Template | undefined { return this.byId.get(id); }
}

/** Pack ids a workflow calls, wherever an action can hide (foreach.do, parallel branches, agent tools). */
export function packsUsed(steps: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 8 || !Array.isArray(steps)) return out;
  for (const s of steps as Record<string, unknown>[]) {
    if (!s || typeof s !== "object") continue;
    if (s.type === "action" && typeof s.action === "string") out.add(s.action.split(".")[0]!);
    if (s.type === "agent" && Array.isArray(s.tools)) for (const t of s.tools) if (typeof t === "string" && t.includes(".")) out.add(t.split(".")[0]!);
    if (s.do) packsUsed([s.do], out, depth + 1);
    if (s.branches) packsUsed(s.branches, out, depth + 1);
  }
  return out;
}

/** Secret names referenced anywhere in a workflow's templates. */
export function secretsUsed(wf: unknown): Set<string> {
  return new Set([...JSON.stringify(wf).matchAll(/\bsecrets\s*\.\s*([A-Za-z0-9_]+)/g)].map((m) => m[1]!));
}

export type Readiness = {
  ready: boolean;
  packs: { id: string; loaded: boolean; secrets_missing: string[] }[];
  secrets: { name: string; set: boolean }[];
  problems: string[];
  /** References that would read as nothing (server/app.ts). Shown, never blocking. */
  warnings?: string[];
  /** Conditions that would misread a yes or no, given what the source has sent. A list of its own: nothing here comes out
   *  blank. Shown, never blocking. */
  condition_warnings?: string[];
};

/** What still has to be set before a workflow may run for real. `secretSet` must not reveal values. */
export function readiness(wf: { steps?: unknown }, packs: PackRegistry, secretSet: (name: string) => boolean, declared: string[] = []): Readiness {
  const p = [...new Set([...packsUsed(wf.steps), ...declared])].sort().map((id) => {
    const pk = packs.byId.get(id);
    return { id, loaded: !!pk, secrets_missing: (pk?.secrets ?? []).filter((n) => !secretSet(n)) };
  });
  const s = [...secretsUsed(wf)].sort().map((name) => ({ name, set: secretSet(name) }));
  const problems = [
    ...p.filter((x) => !x.loaded).map((x) => `pack "${x.id}" is not installed`),
    ...p.flatMap((x) => x.secrets_missing.map((n) => `pack "${x.id}" needs secret ${n}`)),
    ...s.filter((x) => !x.set).map((x) => `secret ${x.name} is not set`),
  ];
  return { ready: problems.length === 0, packs: p, secrets: s, problems };
}
