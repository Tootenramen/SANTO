// CELIA v0: a dependency-free policy gate. decide(request, policy, ctx) -> allow | deny | confirm, always naming the rule.
// DEFAULT DENY. FAIL CLOSED: any error, bad policy or bad request is a deny. No model is in the decision path.
// proposer != approver != executor: a request can never approve itself. Grants are scoped, expiring, revocable, single-use by default.
import { isPrivateAddress } from "../ssrf.ts";

export type Effect = "allow" | "deny" | "confirm";
export type Decision = { decision: Effect; rule: string; reason: string };
export type Party = { id: string; kind: "human" | "agent" | "service" };
export type Request = { id: string; proposer: Party; executor: Party; action: string; resource: string; grantId?: string };
export type Rule = { id: string; effect: Effect; actions: string[]; resources: string[]; proposers?: string[]; approvers?: string[] };
/** roles: who holds which role (data, in the policy). A confirm rule with `approvers` only accepts a grant from a holder of one of those roles. */
export type Policy = { version: number; id: string; maxGrantTtlMs: number; rules: Rule[]; roles?: Record<string, string[]> };
export type Grant = {
  id: string; proposer: string; executor: string; action: string; resource: string;
  approver: Party; issuedAt: number; expiresAt: number; revoked?: boolean; maxUses?: number;
};
export type Ctx = { now: () => number; grants: (id: string) => Grant | undefined; uses: (grantId: string) => number };

const ACTION_RE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,6}$/;
const RESOURCE_RE = /^[A-Za-z0-9_.:\/@-]{1,256}$/;
const ID_RE = /^[A-Za-z0-9_.:@-]{1,128}$/;
const KINDS = new Set(["human", "agent", "service"]);
const deny = (rule: string, reason: string): Decision => ({ decision: "deny", rule, reason });

/** Pattern grammar: exact, "*" (all), "a.b.*" (prefix, actions) or "a/b/*" (prefix, resources). Nothing else is a wildcard. */
export function matches(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith(".*") || pattern.endsWith("/*")) return value.startsWith(pattern.slice(0, -1)) && value.length > pattern.length - 1;
  return pattern === value;
}

/** Returns a reason when the policy is unusable (the gate then denies everything), else null. */
export function policyProblem(p: unknown): string | null {
  const o = p as Partial<Policy> | null;
  if (!o || typeof o !== "object" || Array.isArray(o)) return "policy is not an object";
  if (o.version !== 1) return "unsupported policy version";
  if (typeof o.id !== "string" || !ID_RE.test(o.id)) return "policy id invalid";
  if (!Number.isSafeInteger(o.maxGrantTtlMs) || (o.maxGrantTtlMs as number) <= 0) return "maxGrantTtlMs must be a positive integer";
  if (!Array.isArray(o.rules)) return "rules must be an array";
  const seen = new Set<string>();
  for (const r of o.rules) {
    if (!r || typeof r !== "object" || typeof r.id !== "string" || !ID_RE.test(r.id)) return "rule id invalid";
    if (seen.has(r.id)) return `duplicate rule id ${r.id}`;
    seen.add(r.id);
    if (r.effect !== "allow" && r.effect !== "deny" && r.effect !== "confirm") return `rule ${r.id}: bad effect`;
    for (const k of ["actions", "resources"] as const) {
      const a = r[k] as unknown;
      if (!Array.isArray(a) || a.length === 0 || a.some((x) => typeof x !== "string" || x.length === 0 || x.length > 256)) return `rule ${r.id}: ${k} must be a non-empty string array`;
    }
    if (r.proposers !== undefined && (!Array.isArray(r.proposers) || r.proposers.some((x) => typeof x !== "string"))) return `rule ${r.id}: proposers invalid`;
    if (r.approvers !== undefined) {
      if (!Array.isArray(r.approvers) || r.approvers.length === 0 || r.approvers.some((x) => typeof x !== "string" || !ID_RE.test(x))) return `rule ${r.id}: approvers must be a non-empty list of role names`;
      if (r.effect !== "confirm") return `rule ${r.id}: approvers only makes sense on a confirm rule`;
    }
  }
  if (o.roles !== undefined) {
    if (!o.roles || typeof o.roles !== "object" || Array.isArray(o.roles)) return "roles must be an object";
    for (const [who, rs] of Object.entries(o.roles)) if (!ID_RE.test(who) || !Array.isArray(rs) || rs.some((x) => typeof x !== "string" || !ID_RE.test(x))) return `roles for ${who} invalid`;
  }
  return null;
}

function party(x: unknown): x is Party {
  const o = x as Party;
  return !!o && typeof o === "object" && typeof o.id === "string" && ID_RE.test(o.id) && KINDS.has(o.kind);
}

/** Structural request check, plus hard denials that no policy can override (traversal, encoded tricks, private-network URLs). */
function requestProblem(r: unknown): Decision | null {
  const q = r as Request;
  if (!q || typeof q !== "object") return deny("request.invalid", "request is not an object");
  if (typeof q.id !== "string" || !ID_RE.test(q.id)) return deny("request.invalid", "request id invalid");
  if (!party(q.proposer) || !party(q.executor)) return deny("request.invalid", "proposer/executor invalid");
  if (typeof q.action !== "string" || !ACTION_RE.test(q.action)) return deny("request.invalid", "action must be a dotted lowercase identifier");
  if (q.grantId !== undefined && (typeof q.grantId !== "string" || !ID_RE.test(q.grantId))) return deny("request.invalid", "grantId invalid");
  if (typeof q.resource !== "string") return deny("request.invalid", "resource must be a string");
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^\/?#]*)/i.exec(q.resource);
  if (m) {
    const host = m[2]!.replace(/^.*@/, "") /* the LAST @ ends the userinfo, as a URL parser reads it */.replace(/:\d+$/, "").replace(/\.+$/, "").toLowerCase(); // trailing dot: "localhost." is still localhost
    if (!host || host === "localhost" || /\.(localhost|local|internal|localdomain)$/.test(host)) return deny("hard.ssrf", "resource names a local/internal host");
    if (/^0x|^\d+$/i.test(host)) return deny("hard.ssrf", "resource host is a numeric alias");
    if (/^[\d.]+$|^\[?[0-9a-f:]+\]?$/i.test(host) && isPrivateAddress(host)) return deny("hard.ssrf", "resource names a private or metadata address");
  }
  const bare = q.resource.replace(/^[a-z][a-z0-9+.-]*:\/\/[^\/]*/i, "");
  if (/%2e|%2f|%5c|%00/i.test(q.resource) || /(^|[\/\\])\.\.([\/\\]|$)/.test(bare) || q.resource.includes("\\") || q.resource.includes("\0")) return deny("hard.traversal", "resource contains a traversal or encoded path trick");
  // Patterns compare strings, so "a/./b", "a//b" and "/a/b" would step around a rule on "a/b". Only a trailing slash may be empty.
  const segments = (m ? bare.replace(/^\//, "") : q.resource).split("/");
  if (segments.some((s, i) => s === "." || (s === "" && i < segments.length - 1))) return deny("hard.traversal", "resource has a '.' or empty path segment");
  if (!RESOURCE_RE.test(q.resource)) return deny("request.invalid", "resource has characters outside the allowed set");
  return null;
}

function checkGrant(q: Request, p: Policy, limits: Rule[], g: Grant | undefined, c: Ctx): Decision | null {
  if (!g) return deny("grant.missing", "no such grant");
  if (g.revoked) return deny("grant.revoked", "grant was revoked");
  const now = c.now();
  if (!Number.isFinite(g.expiresAt) || !Number.isFinite(g.issuedAt)) return deny("grant.invalid", "grant times invalid");
  if (now >= g.expiresAt) return deny("grant.expired", "grant expired");
  if (now < g.issuedAt) return deny("grant.invalid", "grant not yet valid");
  if (g.expiresAt - g.issuedAt > p.maxGrantTtlMs) return deny("grant.ttl", "grant lifetime exceeds policy maximum");
  if (!party(g.approver) || g.approver.kind !== "human") return deny("grant.approver", "only a human may approve");
  if (g.approver.id === q.proposer.id || g.approver.id === q.executor.id) return deny("sod.self_approval", "proposer, approver and executor must be three different parties");
  if (q.proposer.id === q.executor.id) return deny("sod.proposer_executor", "proposer and executor must differ");
  if (g.proposer !== q.proposer.id || g.executor !== q.executor.id) return deny("grant.scope", "grant was issued to different parties");
  if (g.action === "*" || !matches(g.action, q.action)) return deny("grant.scope", "grant does not cover this action");
  if (g.resource === "*" || !matches(g.resource, q.resource)) return deny("grant.scope", "grant does not cover this resource");
  for (const rule of limits) if (rule.approvers) { // F22: who may approve THIS kind of action; every matching confirm rule binds
    const held = Object.hasOwn(p.roles ?? {}, g.approver.id) ? p.roles![g.approver.id]! : [];
    if (!held.some((x) => rule.approvers!.includes(x))) return deny("role.approver", `${g.approver.id} does not hold a role allowed to approve ${rule.id}`);
  }
  if (c.uses(g.id) >= (g.maxUses ?? 1)) return deny("grant.used", "grant already used (replay)");
  return null;
}

export function decide(request: unknown, policy: unknown, ctx: Ctx): Decision {
  try {
    const bad = policyProblem(policy);
    if (bad) return deny("policy.invalid", bad);
    const p = policy as Policy;
    const rb = requestProblem(request);
    if (rb) return rb;
    const q = request as Request;
    const hits = p.rules.filter((r) => r.actions.some((a) => matches(a, q.action)) && r.resources.some((x) => matches(x, q.resource)) &&
      (!r.proposers || r.proposers.includes(q.proposer.id)));
    const d = hits.find((r) => r.effect === "deny");
    if (d) return deny(d.id, "denied by rule");
    // The most restrictive match decides, so the order of the file never loses a human: any confirm beats any allow.
    const confirms = hits.filter((r) => r.effect === "confirm");
    const rule = confirms[0] ?? hits[0];
    if (!rule) return deny("default.deny", "no rule allows this");
    if (rule.effect === "allow") {
      if (q.proposer.id === q.executor.id && q.proposer.kind !== "human") return deny("sod.proposer_executor", "an agent may not execute its own proposal");
      return { decision: "allow", rule: rule.id, reason: "allowed by rule" };
    }
    // confirm: a human grant is required, issued by someone who is neither proposer nor executor
    if (q.grantId === undefined) return { decision: "confirm", rule: rule.id, reason: "needs a human grant" };
    const gb = checkGrant(q, p, confirms,ctx.grants(q.grantId), ctx);
    if (gb) return gb;
    return { decision: "allow", rule: rule.id, reason: `confirmed by grant ${q.grantId}` };
  } catch (e) {
    return deny("fail.closed", `error in gate: ${(e as Error).message}`);
  }
}
