// CELIA policy linter: static review of a policy file. CLI: node server/security/celia/lint.ts <policy.json>  (exit 0 clean, 1 findings, 2 unusable)
import { readFileSync } from "node:fs";
import { policyProblem, type Policy, type Rule } from "./decide.ts";

export type LintFinding = { id: string; rule?: string; message: string };

/** True when pattern a matches every value pattern b can match. */
function covers(a: string, b: string): boolean {
  if (a === "*" || a === b) return true;
  if (a.endsWith(".*") || a.endsWith("/*")) { const pre = a.slice(0, -1); return b.startsWith(pre) && (b !== pre); }
  return false;
}
const coversAll = (as: string[], bs: string[]) => bs.every((b) => as.some((a) => covers(a, b)));

export function lint(policy: unknown): LintFinding[] {
  const bad = policyProblem(policy);
  if (bad) return [{ id: "policy.invalid", message: bad }];
  const p = policy as Policy;
  const out: LintFinding[] = [];
  const held = new Set(Object.values(p.roles ?? {}).flat());
  p.rules.forEach((r: Rule, i) => {
    // decide() takes the most restrictive match: deny, then confirm, then allow. So a covering deny shadows anything; a covering
    // confirm shadows an allow wherever it is listed; among equals the earlier one answers. A confirm that limits approvers
    // still binds under any other confirm, so only a deny shadows it.
    const outranks = (e: Rule, j: number) => e.effect === "deny" || (r.effect === "allow" ? e.effect === "confirm" || j < i : e.effect === "confirm" && j < i && !r.approvers);
    const by = p.rules.find((e, j) => e.id !== r.id && outranks(e, j) && coversAll(e.actions, r.actions) && coversAll(e.resources, r.resources) && (!e.proposers || (r.proposers && r.proposers.every((x) => e.proposers!.includes(x)))));
    if (r.effect !== "deny" && by) out.push({ id: "rule.shadowed", rule: r.id, message: `${r.id} can never decide anything: ${by.id} covers it` });
    if (r.effect === "allow" && (r.actions.includes("*") || r.resources.includes("*"))) out.push({ id: "rule.allow_wide", rule: r.id, message: `${r.id} allows with a wildcard action or resource` });
    for (const role of r.approvers ?? []) if (!held.has(role)) out.push({ id: "role.unheld", rule: r.id, message: `${r.id} needs role ${role} but nobody in policy.roles holds it: it can never be approved` });
  });
  if (p.maxGrantTtlMs > 24 * 3600_000) out.push({ id: "ttl.long", message: "maxGrantTtlMs is over 24 hours; approvals should be short-lived" });
  return out;
}

if (process.argv[1]?.endsWith("lint.ts") && process.argv[2]) {
  let pol: unknown;
  try { pol = JSON.parse(readFileSync(process.argv[2], "utf8")); } catch (e) { console.error(`unusable: ${(e as Error).message}`); process.exit(2); }
  const f = lint(pol);
  for (const x of f) console.log(`${x.id}${x.rule ? ` [${x.rule}]` : ""}: ${x.message}`);
  if (f.some((x) => x.id === "policy.invalid")) process.exit(2);
  console.log(f.length ? `${f.length} finding(s)` : "clean");
  process.exit(f.length ? 1 : 0);
}
