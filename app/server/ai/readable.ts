// APP-15, the first honest step of "a new tool arrives: SANTO learns it". From a hook's learned SHAPE (field paths and
// types, never values) this says which offline rules have the fields they need and which templates read fields this
// source has sent. It installs, enables and changes nothing. Having the fields is not the same as detecting anything:
// whether a rule fires depends on values, which a shape does not hold.
// One limit of a shape: it joins nested names with dots, so a flat key that itself contains a dot ("event.action") looks
// like nesting here, while the analyst reads it as one name. For such sources this can list more than the rules read.
import { ATTACK_RULES, FAIL_KEYS, HEADLINE_KEY, NET_KEYS, SECRET_KEYS, SEV_KEYS } from "./analyst.ts";
import { EVENT_NAMES, FINDING_PREFIXES, NAME_KEYS } from "./catalog.ts";
import { oneLine } from "./harden.ts";
import type { Shape } from "./author.ts";

const PRIVILEGE_KEYS = ["privileged", "isadmin", "hasadmin", "admin", "role", "rolename"];

/** For each field rule of the analyst: groups of field names. A rule can only fire when every group has at least one of
 *  its names in the event. readable.test.ts checks this table against the rules themselves. */
export const RULE_NEEDS: Record<string, string[][]> = {
  "vendor-critical": [SEV_KEYS], "vendor-high": [SEV_KEYS], "vendor-medium": [SEV_KEYS],
  "anonymizer-net": [NET_KEYS],
  "anonymizer-privileged": [PRIVILEGE_KEYS, NET_KEYS],
  "guessing": [FAIL_KEYS],
  "guessing-then-success": [FAIL_KEYS, ["succeededafter", "successafter", "succeeded", "accepted"]],
  "push-bombing": [["pushdenials", "mfadenials", "denials", "denycount"]],
  "external-forward": [["forwardto", "forwardingaddress", "redirectto", "forwardingsmtpaddress"], ["external", "isexternal"]],
  "unverified-app": [["publisherverified", "verifiedpublisher", "isverified"]],
  "unsigned-binary": [["signaturestatus", "signature", "signed", "issigned"]],
  "temp-path-service": [["imagepath", "path", "binarypath", "command", "commandline"], ["eventtype", "type", "action", "operation", "title", "eventname", "name"]],
  "unknown-network-credential": [["knownnetwork", "trustednetwork", "isknownnetwork"]],
  "dormant-privileged": [["lastlogindays", "dayssincelogin", "inactivedays"], PRIVILEGE_KEYS],
  "lookalike-domain": [["similarity", "similarityscore"], ["domain"]],
  "blocked-attack-spike": [["blocked", "blockedcount", "blocks"]],
  "directory-recon": [["objectsqueried", "ldapqueries", "privilegedgroupsqueried"]],
  "regular-beacon": [["intervaljitterpct", "jitterpct", "jitterpercent"], ["connections", "connectioncount"]],
  "long-dns-labels": [["avglabellength", "averagelabellength"], ["querycount", "queries"]],
  "browser-store-read": [["filename", "filepath", "targetfilename", "targetfile"], ["process", "processname", "image", "processpath"]],
  "rc4-ticket-burst": [["cipher", "encryptiontype", "ticketencryptiontype"], ["spncount", "tgscount", "ticketcount"]],
  "user-reported-fraud": [["reason"]],
  "cloud-owner-grant": [NAME_KEYS, ["rolename", "roledefinitionname"]],
  "secret-in-repo": [SECRET_KEYS],
  "secret-in-public-repo": [SECRET_KEYS, ["private", "visibility"]],
};

export type FieldRule = { id: string; tactic: string; label: string; reads: string[] };
export type Readable = {
  /** Leaf fields in the shape that can hold a value. */
  fields: number;
  severity_fields: string[];
  /** Fields where a well-known vendor event name would be recognised, if the value is one. */
  event_name_fields: string[];
  /** Fields the routine rules may read. With none (and no plain-text body) nothing from this source can read as routine. */
  headline_fields: string[];
  can_read_routine: boolean;
  /** Field rules whose every needed field has been seen. */
  ready: FieldRule[];
  /** Field rules with some of what they need; `missing` lists, per unmet need, the field names that would meet it. */
  partial: (FieldRule & { missing: string[][] })[];
  field_rules_total: number;
  text_rules_total: number;
  vendor_names_known: number;
  /** true when nothing about the field names helps: only the word-search rules apply. */
  nothing: boolean;
  summary: string[];
};

type Leaf = { path: string; key: string; types: string[] };

// What the rules can do with a value depends on its type. Most field rules compare words, so a number or true/false in
// those fields reads as nothing; the yes/no fields need true/false (as such or as a word).
const WORD_KEYS = new Set([...SEV_KEYS, ...NET_KEYS, ...NAME_KEYS, "title", "cipher", "encryptiontype", "ticketencryptiontype", "reason", "filename", "filepath",
  "targetfilename", "targetfile", "process", "processname", "image", "processpath", "imagepath", "path", "binarypath", "command", "commandline",
  "rolename", "roledefinitionname", "role", "signature", "signaturestatus", "visibility"]);
const YES_NO_KEYS = new Set(["privileged", "isadmin", "hasadmin", "admin", "succeededafter", "successafter", "succeeded", "accepted", "external", "isexternal",
  "publisherverified", "verifiedpublisher", "isverified", "issigned", "knownnetwork", "trustednetwork", "isknownnetwork", "private"]);
function usable(l: Leaf): boolean {
  if (WORD_KEYS.has(l.key)) return l.types.includes("string");
  if (YES_NO_KEYS.has(l.key)) return l.types.includes("boolean") || l.types.includes("string");
  return true;
}

/** A shape path ("$.alert.src_ip", "$.items[].name") as the analyst names the field ("srcip", "name"). */
function leaves(shape: Shape): Leaf[] {
  const out: Leaf[] = [];
  for (const [path, types] of Object.entries(shape)) {
    if (path === "$" || !Array.isArray(types) || !types.some((t) => t === "string" || t === "number" || t === "boolean")) continue;
    const last = path.replace(/(\[\])+$/, "").split(".").at(-1) ?? "";
    const key = last.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (key) out.push({ path, key, types });
  }
  return out;
}

const TITLE_NAMES = /^(?:title|name|eventname|event|summary|alertname)$/;
const BODY_NAMES = /^(?:msg|message|log)$/;

/** A routine rule reads a field only when it holds words, it is not a bare list item, and it and every object above it is
 *  a headline or a known container. (headlines() in analyst.ts.) */
const CONTAINER = /^(?:detail|data|payload|record|records|alerts|body|finding|findings|object|attributes|properties|resource)$/;
function isHeadline({ path, types }: Leaf): boolean {
  if (!types.includes("string") || path.endsWith("[]")) return false;
  const parts = path.split(".").slice(1).map((p) => p.replace(/(\[\])+$/, "").toLowerCase().replace(/[^a-z]/g, ""));
  const leaf = parts.pop() ?? "";
  return HEADLINE_KEY.test(leaf) && parts.every((p) => HEADLINE_KEY.test(p) || CONTAINER.test(p));
}

/** Field names come from whoever sends events: one line each, bounded, to be shown as text. */
const shown = (paths: string[]) => paths.slice(0, 8).map((p) => oneLine(p).slice(0, 120));

export function readableBy(shape: Shape): Readable {
  const all = leaves(shape);
  const withKeys = (keys: readonly string[]) => all.filter((l) => keys.includes(l.key) && usable(l)).map((l) => l.path);
  const ready: Readable["ready"] = [], partial: Readable["partial"] = [];
  const fieldRules = ATTACK_RULES.filter((r) => Object.hasOwn(RULE_NEEDS, r.id));
  for (const r of fieldRules) {
    const needs = RULE_NEEDS[r.id]!, found = needs.map((group) => withKeys(group));
    if (found.every((f) => !f.length)) continue;
    const base = { id: r.id, tactic: r.tactic, label: r.label, reads: shown([...new Set(found.flat())]) };
    if (found.every((f) => f.length)) ready.push(base);
    else partial.push({ ...base, missing: needs.filter((_, i) => !found[i]!.length) });
  }
  const severity_fields = shown(withKeys(SEV_KEYS));
  const event_name_fields = shown(withKeys(NAME_KEYS));
  // Beside a title, "message" and "log" are body text, which routine rules do not read.
  const parent = (p: string) => p.slice(0, p.lastIndexOf("."));
  const titled = new Set(all.filter((l) => TITLE_NAMES.test(l.key) && l.types.includes("string")).map((l) => parent(l.path)));
  const headline_fields = shown(all.filter((l) => isHeadline(l) && !(BODY_NAMES.test(l.key) && titled.has(parent(l.path)))).map((l) => l.path));
  // How a plain-text body is stored: { text } and nothing else. The rules read all of it.
  const plainText = all.length === 1 && all[0]!.path === "$.text";
  const can_read_routine = plainText || headline_fields.length > 0;
  const vendor_names_known = Object.keys(EVENT_NAMES).length + FINDING_PREFIXES.length;
  const text_rules_total = ATTACK_RULES.filter((r) => r.re).length;
  const nothing = !ready.length && !partial.length && !event_name_fields.length && !headline_fields.length && !plainText;

  const summary: string[] = [];
  if (!all.length) summary.push("No fields have been learned from this source yet. Send it one event.");
  else {
    summary.push(`${text_rules_total} attack rules search the words of every event, whatever the fields are called.`);
    if (nothing) summary.push("None of the other rules recognises a field name from this source. Expect many alerts from it to read 'unknown': a person should read those.");
    if (severity_fields.length) summary.push("The tool's own severity rating can be read.");
    else if (all.some((l) => SEV_KEYS.includes(l.key))) summary.push("This source sends its severity as a number. The rules read severity only as a word, so the tool's own rating is not counted.");
    else if (!plainText) summary.push("No severity field is recognised, so the tool's own rating is not counted.");
    if (event_name_fields.length) summary.push(`A well-known vendor event name would be recognised (${vendor_names_known} names and families are known). Whether this tool sends any of them cannot be told from field names.`);
    if (ready.length) summary.push(`${ready.length} of ${fieldRules.length} field rules have every field they need. That does not mean they will fire: it depends on the values.`);
    if (!can_read_routine) summary.push("No headline field (title, event, action, status, message...) is recognised, so nothing from this source can read as routine.");
  }
  return {
    fields: all.length, severity_fields, event_name_fields, headline_fields, can_read_routine, ready, partial,
    field_rules_total: fieldRules.length, text_rules_total, vendor_names_known, nothing, summary,
  };
}
export type TemplateFields = { id: string; title: string; workflow: { trigger?: { when?: unknown }; steps?: unknown } };
export type TemplateFit = {
  id: string; title: string;
  /** Event fields the trigger condition names; this source has sent all of them. */
  trigger_fields: string[];
  seen: string[]; missing: string[];
};

const BODY_REF = /\bevent\.body((?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d{1,4}\])+)/g;
const refs = (v: unknown): string[] => [...new Set([...JSON.stringify(v ?? null).matchAll(BODY_REF)].map((m) => `$${m[1]!.replace(/\[\d+\]/g, "[]")}`))];

/**
 * Which templates read fields this source has sent. A template is listed only when its trigger condition names at least
 * one event field and this source has sent every one of them: with a field of the trigger never seen, "it fits" would be
 * a guess. (A trigger written with alternatives can fire with only some of them; such a template is left out, not
 * claimed.) A template with its trigger seen but under half of all the fields it reads is only counted, in `loose`: on
 * the sample sources those matched on one common word such as a title. Order: the larger share of all referenced fields
 * seen, then more fields seen, then id.
 */
export function templateFits(shape: Shape, templates: TemplateFields[]): { fits: TemplateFit[]; loose: number } {
  const has = (p: string) => Object.hasOwn(shape, p);
  const out: TemplateFit[] = [];
  let loose = 0;
  for (const t of templates) {
    const trigger = refs(t.workflow.trigger?.when);
    if (!trigger.length || !trigger.every(has)) continue;
    const every = [...new Set([...trigger, ...refs(t.workflow.steps)])];
    const seen = every.filter(has);
    if (seen.length * 2 < every.length) { loose++; continue; }
    out.push({ id: t.id, title: t.title, trigger_fields: trigger, seen, missing: every.filter((p) => !has(p)) });
  }
  const share = (f: TemplateFit) => f.seen.length / (f.seen.length + f.missing.length);
  return { fits: out.sort((a, b) => share(b) - share(a) || b.seen.length - a.seen.length || a.id.localeCompare(b.id)), loose };
}
