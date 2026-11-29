// What the admin route accepts as a secret's limit. The vault enforces limits (server/security/vault.ts); these are the
// same refusals as the offline tool (server/security/scopesecret.ts), so a typo cannot cut a running workflow off unnoticed.
import type { DatabaseSync } from "node:sqlite";
import type { Scopes } from "./security/vault.ts";

/** `input` is the request body: { workflows?: string[], packs?: string[] } to set (replaces), or { clear: true }. */
export function secretScopes(db: DatabaseSync, input: unknown): { scopes: Scopes | null } | { error: string } {
  const usage = "send { workflows?: [ids], packs?: [ids] } or { clear: true }";
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: usage };
  const o = input as Record<string, unknown>;
  const keys = Object.keys(o);
  if (o.clear !== undefined) return o.clear === true && keys.length === 1 ? { scopes: null } : { error: usage };
  const list = (v: unknown): v is string[] => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim() !== ""));
  if (keys.some((k) => k !== "workflows" && k !== "packs") || !list(o.workflows) || !list(o.packs)) return { error: usage };
  const scopes: Scopes = {};
  if ((o.workflows as string[] | undefined)?.length) scopes.workflows = o.workflows as string[];
  if ((o.packs as string[] | undefined)?.length) scopes.packs = o.packs as string[];
  if (!scopes.workflows && !scopes.packs) return { error: "a limit must name at least one workflow, source or pack (send { clear: true } to remove it)" };
  const ids = (t: "workflows" | "sources") => (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t) ? (db.prepare(`SELECT id FROM ${t}`).all() as { id: string }[]).map((r) => r.id) : []);
  const known = new Set([...ids("workflows"), ...ids("sources").map((i) => `source:${i}`)]);
  const unknown = (scopes.workflows ?? []).filter((i) => !known.has(i));
  // Pack ids are not checked: packs are files, not rows.
  return unknown.length ? { error: `no such workflow or source: ${unknown.slice(0, 10).join(", ").slice(0, 300)}` } : { scopes };
}
