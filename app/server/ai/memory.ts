// APP-11, ANA memory, the smallest honest step: facts about this environment that a PERSON confirms ("this host is a
// backup server"). This file is the shape and the rules; storing them and the screen are not here. Two limits, each held
// by the way this is built and checked by memory.test.ts:
//   1. A model never writes one. A fact is a value of a strict form plus a role from a fixed list: there is no free text,
//      so nothing a model or an event says can be stored as knowledge. Who confirmed it comes from the signed-in session,
//      never from the request body, and nothing in the engine or the model code imports this file.
//   2. A fact never turns an attack reading into routine. It is not an input to the analyst, the severity floor or any
//      prompt. It can add a note beside a reading and raise an item's place in the "do first" list. Nothing else.
// Facts are not put into prompts: they would tell a hosted model about your network.
import { isIP } from "node:net";
import { Fields } from "./analyst.ts";
import { oneLine } from "./harden.ts";

export type Subject = "host" | "account" | "ip" | "domain";

type RoleInfo = { label: string; subjects: Subject[]; important: boolean };
const role = (label: string, important: boolean, ...subjects: Subject[]): RoleInfo => ({ label, important, subjects });
/** The whole vocabulary. `important` only ever raises an item in the "do first" list. */
export const ROLES: Record<string, RoleInfo> = {
  "domain-controller": role("a domain controller", true, "host", "ip"),
  "backup-server": role("a backup server", true, "host", "ip"),
  "critical-server": role("a server the business depends on", true, "host", "ip"),
  "jump-host": role("a jump host", true, "host", "ip"),
  "build-server": role("a build server", true, "host", "ip"),
  "vulnerability-scanner": role("a vulnerability scanner", false, "host", "ip"),
  "test-machine": role("a test machine", false, "host", "ip"),
  "vpn-exit": role("your VPN's exit address", false, "ip"),
  "office-network": role("an office address of yours", false, "ip"),
  "admin-account": role("an administrator account", true, "account"),
  "break-glass-account": role("an emergency (break-glass) account", true, "account"),
  "executive-account": role("an executive's account", true, "account"),
  "service-account": role("a service account", false, "account"),
  "shared-account": role("a shared account", false, "account"),
  "our-domain": role("a domain of yours", false, "domain"),
  "partner-domain": role("a partner's domain", false, "domain"),
};

export type Fact = { subject: Subject; value: string; role: string; confirmed_by: string; confirmed_at: number; expires_at: number };
/** The signed-in person confirming a fact. Build it from the authenticated session only. */
export type Confirmer = { user: string };

const NAME = /^[a-z0-9_](?:[a-z0-9._-]{0,251}[a-z0-9_$])?$/;
const VALUE: Record<Subject, (v: string) => boolean> = {
  host: (v) => NAME.test(v),
  // user, user@domain, DOMAIN\user, svc_name$
  account: (v) => v.length <= 254 && /^(?:[a-z0-9._-]{1,100}\\)?[a-z0-9_][a-z0-9._+-]{0,100}\$?(?:@[a-z0-9.-]{1,150})?$/.test(v),
  ip: (v) => isIP(v) !== 0,
  domain: (v) => v.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(v),
};
/** A confirmed fact does not stay true forever: this is the longest one may stand before a person confirms it again. */
export const MAX_FACT_DAYS = 365;
const DAY = 86_400_000;
const INPUT_KEYS = ["subject", "value", "role", "days"];

/**
 * A new fact from what a person typed on a confirm screen. `input` is the request body: { subject, value, role, days? }.
 * Any other key is refused, so a caller cannot supply who confirmed it or when. `days` defaults to the longest allowed.
 */
export function newFact(input: unknown, by: Confirmer, now: number): { fact: Fact } | { error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "a fact is an object with subject, value and role" };
  const o = input as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !INPUT_KEYS.includes(k));
  if (extra.length) return { error: `unknown field: ${oneLine(extra[0]!).slice(0, 40)}` };
  const subject = o.subject;
  if (subject !== "host" && subject !== "account" && subject !== "ip" && subject !== "domain") return { error: "subject must be host, account, ip or domain" };
  if (typeof o.role !== "string" || !Object.hasOwn(ROLES, o.role) || !ROLES[o.role]!.subjects.includes(subject)) return { error: `choose a role that fits a ${subject}` };
  const value = typeof o.value === "string" ? o.value.trim().toLowerCase() : "";
  if (!VALUE[subject](value)) return { error: `that is not a ${subject === "ip" ? "IP address" : `${subject} name`}` };
  const days = o.days === undefined ? MAX_FACT_DAYS : o.days;
  if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > MAX_FACT_DAYS) return { error: `days must be a whole number from 1 to ${MAX_FACT_DAYS}` };
  const user = typeof by?.user === "string" ? by.user.trim() : "";
  if (!user) return { error: "a fact needs the signed-in person who confirms it" };
  return { fact: { subject, value, role: o.role, confirmed_by: user, confirmed_at: now, expires_at: now + days * DAY } };
}

/** Field names (as the analyst flattens them) that can hold each kind of subject. */
export const SUBJECT_KEYS: Record<Subject, string[]> = {
  host: ["host", "hostname", "computer", "computername", "devicename", "agentname", "endpoint", "machine", "workstation"],
  account: ["user", "username", "account", "accountname", "principal", "userprincipalname", "upn", "targetusername", "subjectusername", "actor", "email", "useremail"],
  ip: ["ip", "sourceip", "srcip", "destip", "destinationip", "dstip", "clientip", "ipaddress", "remoteip", "sourceipaddress"],
  domain: ["domain", "targetdomain", "senderdomain", "urldomain"],
};

/** Inside an object that is itself called host, user, actor..., these names hold its identity: { host: { name } }. */
const INNER_KEYS: [Subject, string[]][] = [["host", ["name", "hostname"]], ["account", ["name", "email", "upn", "userprincipalname", "alternateid"]]];
const MAX_NODES = 5000, MAX_KEYS = 500;
const plainKey = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Adds identities written one level down. Bounded, so a hostile body cannot make it walk far. */
function addNested(body: unknown, seen: Map<Subject, Set<unknown>>): void {
  const todo: [unknown, number][] = [[body, 0]];
  for (let n = 0; todo.length && n < MAX_NODES; n++) {
    const [v, depth] = todo.pop()!;
    if (!v || typeof v !== "object" || depth > 7) continue;
    for (const k of Object.keys(v).slice(0, MAX_KEYS)) {
      const child = (v as Record<string, unknown>)[k];
      if (!child || typeof child !== "object") continue;
      todo.push([child, depth + 1]);
      for (const [subject, names] of INNER_KEYS) {
        if (Array.isArray(child) || !SUBJECT_KEYS[subject].includes(plainKey(k))) continue;
        for (const inner of Object.keys(child).slice(0, MAX_KEYS)) {
          const x = (child as Record<string, unknown>)[inner];
          // Read through Fields so the value is cleaned and lower-cased exactly like every other one.
          if (typeof x === "string" && names.includes(plainKey(inner))) for (const y of new Fields({ v: x }).get("v")) seen.get(subject)!.add(y);
        }
      }
    }
  }
}

export type MemoryNote = { subject: Subject; value: string; role: string; important: boolean; text: string };
export const MAX_NOTES = 12;

/**
 * What the confirmed facts say about one event (its parsed body). Exact, whole-value matches in the field names above, so
 * "db1" never matches "db10". It returns notes and nothing else. No note does not mean nothing is known: a source may
 * name its fields differently. Expired and malformed facts are ignored. Important roles come first.
 */
export function notesFor(body: unknown, facts: Fact[], now: number): MemoryNote[] {
  const fields = new Fields(body);
  const seen = new Map<Subject, Set<unknown>>();
  for (const s of Object.keys(SUBJECT_KEYS) as Subject[]) {
    const values = new Set<unknown>();
    for (const k of SUBJECT_KEYS[s]) for (const v of fields.get(k)) values.add(v);
    seen.set(s, values);
  }
  addNested(body, seen);
  const notes: MemoryNote[] = [];
  for (const f of facts) {
    // A stored row is checked again: one with a missing or impossible date is ignored, never "forever" and never a crash.
    if (!(typeof f.expires_at === "number" && f.expires_at > now) || !(f.confirmed_at >= 0 && f.confirmed_at <= now)) continue;
    if (!Object.hasOwn(ROLES, f.role) || !ROLES[f.role]!.subjects.includes(f.subject) || !VALUE[f.subject](f.value)) continue;
    if (!seen.get(f.subject)!.has(f.value)) continue;
    const r = ROLES[f.role]!;
    const when = new Date(f.confirmed_at).toISOString().slice(0, 10);
    notes.push({
      subject: f.subject, value: f.value, role: f.role, important: r.important,
      text: `${oneLine(f.confirmed_by).slice(0, 80)} confirmed on ${when} that ${f.value} is ${r.label}. This does not change the reading: an attacker can use it too. The date is in UTC.`,
    });
  }
  return notes.sort((a, b) => Number(b.important) - Number(a.important) || a.value.localeCompare(b.value) || a.role.localeCompare(b.role)).slice(0, MAX_NOTES);
}
