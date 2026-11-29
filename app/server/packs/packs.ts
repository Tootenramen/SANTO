// Integration packs: declarative JSON files (packs/*.json) that declare actions a workflow can call by name
// (`{ type: "action", action: "<pack>.<action>", input: {...} }`). A pack is DATA, never code: each action is an input
// schema plus an http template. Security rules enforced by the loader and the engine:
//   * A pack may only reference the secrets it declares, and only inside its http template.
//   * A pack only talks to its declared egress hosts (operator config may override them); every redirect hop is held to the same allowlist.
//   * An invalid pack is not loaded at all; a workflow calling a missing pack or action fails closed at run time.
//   * Every loaded pack is identified by the sha256 of its file, recorded in the audit log and in each step record.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { checkTemplates, checkExpr } from "../engine/expr.ts";
import { checkSchema } from "./schema.ts";
import { ESCAPES } from "./escape.ts";
import type { EscapeFormat } from "./escape.ts";
import { validateHostPatterns } from "../security/ssrf.ts";
import type { Schema } from "./schema.ts";
import { validateAuth } from "./auth.ts";
import { checkPack, mayLoad, pin } from "../security/packsign.ts";
import type { TrustFile, Pins, ProvenanceStatus } from "../security/packsign.ts";
import type { PackAuth } from "./auth.ts";
import { checkClip } from "./clip.ts";

export type PackHttp = { method?: string; url: string; headers?: Record<string, string>; body?: unknown; body_encoding?: "json" | "form"; timeout_ms?: number };
export type PackAction = { title?: string; description?: string; input_schema: Schema; http: PackHttp; output?: unknown; requires_approval?: boolean;
  /** Reversible actions: the action that undoes this one (same pack) and its input, templated from {input, output, response}. */
  undo?: { action: string; input?: unknown };
  /** An expression over { output, input }. When it is not true, the service did not accept the change even though the
   *  request succeeded (a 202 that lists its own errors, or names fewer targets than asked): on an undo the rollback is
   *  recorded as failed, on any other call the step's record says confirmed: false and the audit says action.unconfirmed. */
  accepted_when?: string;
  /** Input fields that are a chat message, and the format (packs/escape.ts) the engine holds quoted values in them to: in
   *  a workflow, what each {{ }} puts there (the author's own text is sent as written); from an agent, the whole value. */
  escape?: Record<string, EscapeFormat>;
  /** Display-text input fields (a title, a summary) the engine may cut to their maxLength (packs/clip.ts). */
  clip?: string[] };
export type Pack = {
  id: string; name: string; version: string; description?: string; vendor?: string; category?: string;
  verified?: boolean; docs_url?: string;
  auth?: PackAuth;
  secrets?: string[]; egress_hosts: string[];
  config_schema?: Schema; config?: Record<string, unknown>;
  actions: Record<string, PackAction>;
};
export type LoadedPack = Pack & { sha256: string; file: string; provenance?: { status: ProvenanceStatus; publisher?: string; kid?: string } };
/** A7 provenance policy (server/security/packsign.ts): a pack with a .sig must verify against the trust list and its pinned key;
 *  an unsigned pack loads only when allowUnsigned (the default for unsigned packs is a Director decision). */
export type ProvenancePolicy = { trust: TrustFile; pins: { get(): Pins; set(p: Pins): void }; allowUnsigned: boolean };
export type PackConfig = { config?: Record<string, unknown>; egress_hosts?: string[] };

const ID_RE = /^[a-z0-9][a-z0-9_]{0,39}$/;
const SECRET_RE = /^[A-Za-z0-9_]{1,64}$/;
const MAX_PACK_BYTES = 256_000;
const MAX_ACTIONS = 100;
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);

/** Secret names a template references (`secrets.NAME`), found by a conservative scan of every string. */
function secretRefs(v: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 12) return out;
  if (typeof v === "string") for (const m of v.matchAll(/\bsecrets\s*\.\s*([A-Za-z0-9_]+)|\bsecrets\s*\[/g)) out.add(m[1] ?? "[dynamic]");
  else if (Array.isArray(v)) v.forEach((x) => secretRefs(x, out, depth + 1));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => secretRefs(x, out, depth + 1));
  return out;
}

/** Problems with a pack definition. Empty means loadable. */
export function validatePack(p: unknown): string[] {
  const x = p as Pack;
  if (!x || typeof x !== "object" || Array.isArray(x)) return ["pack must be an object"];
  const errs: string[] = [];
  if (typeof x.id !== "string" || !ID_RE.test(x.id)) errs.push("id must match [a-z0-9][a-z0-9_]{0,39}");
  if (typeof x.name !== "string" || !x.name) errs.push("name required");
  if (typeof x.version !== "string" || !x.version) errs.push("version required");
  const secrets = x.secrets ?? [];
  if (!Array.isArray(secrets) || secrets.some((s) => typeof s !== "string" || !SECRET_RE.test(s))) errs.push("secrets must be an array of [A-Za-z0-9_]{1,64}");
  errs.push(...validateHostPatterns(x.egress_hosts).map((e) => e.replace(/^egress.allow/, "egress_hosts")));
  if (x.config_schema !== undefined) errs.push(...checkSchema(x.config_schema, "config_schema"));
  if (x.config !== undefined && (typeof x.config !== "object" || Array.isArray(x.config))) errs.push("config must be an object");
  const authErrs = validateAuth(x.auth);
  errs.push(...authErrs);
  if (x.auth !== undefined && !authErrs.length) {
    try { checkTemplates(x.auth); } catch (e) { errs.push(`auth: ${(e as Error).message}`); }
    for (const s of secretRefs(x.auth)) if (Array.isArray(secrets) && !secrets.includes(s)) errs.push(`auth: uses secret "${s}" not declared in secrets`);
  }
  if (!x.actions || typeof x.actions !== "object" || Array.isArray(x.actions)) return [...errs, "actions must be an object"];
  const names = Object.keys(x.actions);
  if (names.length === 0) errs.push("at least one action");
  if (names.length > MAX_ACTIONS) errs.push(`at most ${MAX_ACTIONS} actions`);
  for (const n of names) {
    const a = x.actions[n]!;
    const at = `actions.${n}`;
    if (!ID_RE.test(n)) { errs.push(`${at}: name must match [a-z0-9][a-z0-9_]{0,39}`); continue; }
    if (!a || typeof a !== "object") { errs.push(`${at}: must be an object`); continue; }
    errs.push(...checkSchema(a.input_schema, `${at}.input_schema`));
    if (!a.http || typeof a.http !== "object" || typeof a.http.url !== "string") { errs.push(`${at}.http.url required`); continue; }
    if (a.http.method !== undefined && !METHODS.has(String(a.http.method).toUpperCase())) errs.push(`${at}.http.method must be one of ${[...METHODS].join(", ")}`);
    if (a.http.headers !== undefined && (typeof a.http.headers !== "object" || Array.isArray(a.http.headers))) errs.push(`${at}.http.headers must be an object`);
    if (a.http.body_encoding !== undefined && a.http.body_encoding !== "json" && a.http.body_encoding !== "form") errs.push(`${at}.http.body_encoding must be json or form`);
    try { checkTemplates(a.http); if (a.output !== undefined) checkTemplates(a.output); } catch (e) { errs.push(`${at}: ${(e as Error).message}`); }
    for (const s of secretRefs(a.http)) if (!secrets.includes(s)) errs.push(`${at}: uses secret "${s}" not declared in secrets`);
    if (a.output !== undefined && secretRefs(a.output).size) errs.push(`${at}.output: secrets are only available in http`);
    if (a.accepted_when !== undefined) {
      if (typeof a.accepted_when !== "string" || !a.accepted_when || secretRefs(a.accepted_when).size) errs.push(`${at}.accepted_when must be an expression over output and input`);
      else try { checkExpr(a.accepted_when); } catch (e) { errs.push(`${at}.accepted_when: ${(e as Error).message}`); }
    }
    if (a.escape !== undefined) {
      const fields = (a.input_schema as { properties?: object } | undefined)?.properties ?? {};
      if (!a.escape || typeof a.escape !== "object" || Array.isArray(a.escape)) errs.push(`${at}.escape must be an object`);
      else for (const [k, f] of Object.entries(a.escape)) {
        // A misspelled field or format would leave the message unescaped while the pack reads as protected.
        if (!Object.hasOwn(fields, k)) errs.push(`${at}.escape.${k} is not a field of input_schema`);
        if (typeof f !== "string" || !Object.hasOwn(ESCAPES, f)) errs.push(`${at}.escape.${k} must be one of ${Object.keys(ESCAPES).join(", ")}`);
      }
    }
    if (a.clip !== undefined) errs.push(...checkClip(a.clip, a.input_schema, a.http.url, at));
    if (a.undo !== undefined) {
      const u = a.undo as { action?: unknown; input?: unknown };
      if (!u || typeof u !== "object" || typeof u.action !== "string" || !Object.hasOwn(x.actions, u.action) || u.action === n) errs.push(`${at}.undo.action must name another action of this pack`);
      else if ((x.actions[u.action] as PackAction).undo !== undefined) errs.push(`${at}.undo.action must not itself have an undo`);
      try { checkTemplates(u?.input); } catch (e) { errs.push(`${at}.undo.input: ${(e as Error).message}`); }
      if (secretRefs(u?.input).size) errs.push(`${at}.undo.input: secrets are only available in http`);
    }
  }
  return errs;
}

export type PackLoad = { packs: LoadedPack[]; errors: { file: string; errors: string[] }[] };

export function loadPackDir(dir: string, policy?: ProvenancePolicy): PackLoad {
  const out: PackLoad = { packs: [], errors: [] };
  if (!existsSync(dir)) return out;
  const seen = new Set<string>();
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    const file = join(dir, f);
    const raw = readFileSync(file);
    if (raw.length > MAX_PACK_BYTES) { out.errors.push({ file: f, errors: [`larger than ${MAX_PACK_BYTES} bytes`] }); continue; }
    let p: unknown;
    try { p = JSON.parse(raw.toString("utf8")); } catch (e) { out.errors.push({ file: f, errors: [`bad json: ${(e as Error).message}`] }); continue; }
    const errs = validatePack(p);
    const pk = p as Pack;
    let provenance: LoadedPack["provenance"];
    if (policy && !errs.length) {
      const sigFile = `${file}.sig`;
      const pv = checkPack(raw, existsSync(sigFile) ? readFileSync(sigFile, "utf8") : undefined, policy.trust, policy.pins.get());
      if (!mayLoad(pv, { allowUnsigned: policy.allowUnsigned })) errs.push(`provenance ${pv.status}: ${pv.detail}`);
      else {
        provenance = { status: pv.status, publisher: pv.publisher, kid: pv.kid };
        const pr = pin(policy.pins.get(), pv); // trust on first use: the signing key is pinned per pack id
        if (pr.changed) policy.pins.set(pr.pins);
      }
    }
    if (!errs.length && seen.has(pk.id)) errs.push(`duplicate pack id "${pk.id}"`);
    if (errs.length) { out.errors.push({ file: f, errors: errs }); continue; }
    seen.add(pk.id);
    out.packs.push({ ...pk, sha256: createHash("sha256").update(raw).digest("hex"), file: f, provenance });
  }
  return out;
}

/** The live set of loaded packs. `reload()` re-reads the directory; a removed file removes the pack immediately. */
export class PackRegistry {
  dir: string;
  byId = new Map<string, LoadedPack>();
  errors: PackLoad["errors"] = [];
  onLoad?: (r: PackLoad) => void;
  policy?: ProvenancePolicy;
  /** Operator-installed packs (data dir): read after `dir`; an id already loaded from `dir` wins and the duplicate is rejected. */
  extraDir?: string;
  constructor(dir: string, onLoad?: (r: PackLoad) => void, policy?: ProvenancePolicy, extraDir?: string) { this.dir = dir; this.onLoad = onLoad; this.policy = policy; this.extraDir = extraDir; this.reload(); }
  reload(): PackLoad {
    const r = loadPackDir(this.dir, this.policy);
    if (this.extraDir && resolve(this.extraDir) !== resolve(this.dir)) {
      const x = loadPackDir(this.extraDir, this.policy), have = new Set(r.packs.map((p) => p.id));
      for (const p of x.packs) { if (have.has(p.id)) r.errors.push({ file: `local/${p.file}`, errors: [`duplicate pack id "${p.id}"`] }); else r.packs.push(p); }
      r.errors.push(...x.errors.map((e) => ({ ...e, file: `local/${e.file}` })));
    }
    this.byId = new Map(r.packs.map((p) => [p.id, p]));
    this.errors = r.errors;
    this.onLoad?.(r);
    return r;
  }
  list(): LoadedPack[] { return [...this.byId.values()]; }
  /** Resolve "pack.action". Undefined when either is missing: callers must fail closed. */
  action(ref: string): { pack: LoadedPack; name: string; action: PackAction } | undefined {
    const m = /^([a-z0-9][a-z0-9_]{0,39})\.([a-z0-9][a-z0-9_]{0,39})$/.exec(ref);
    if (!m) return undefined;
    const pack = this.byId.get(m[1]!);
    if (!pack || !Object.hasOwn(pack.actions, m[2]!)) return undefined;
    return { pack, name: m[2]!, action: pack.actions[m[2]!]! };
  }
}
