// Users, roles, scoped tokens, sessions and separation of duties (SEC-1). Self-contained: it owns its tables, so the admin
// API only has to call `authenticate()` and `authorize()` (or `permissionFor()` per route). Rules:
//   * Deny by default: an unknown write needs `admin` (an unknown GET needs `read`); an unknown permission is granted to nobody.
//   * Tokens are `hf_<id>_<secret>`; only SHA-256(secret) is stored (the secret is 256 random bits, so a fast hash is
//     enough), it is compared in constant time, and the plaintext is returned once at creation.
//   * A token's power is its user's CURRENT role intersected with its scopes, so a demotion takes effect immediately.
//   * Passwords use scrypt; a login is throttled per user name and per client address, and an unknown user still costs
//     one scrypt so timing does not reveal which names exist.
//   * Separation of duties: when a workflow sets it, the person who triggered a run, or who last edited the workflow,
//     cannot approve that run.
//   * The last active admin cannot be demoted, disabled or deleted (no lock-out). Every change is audited.
//   * Break-glass (IDEAS-security #3): a signed-in analyst or approver can take a time-boxed (<= 1 h) elevated session with a
//     written reason. It carries every permission EXCEPT users.manage (no new users, roles or tokens for others, so an emergency
//     cannot be turned into a standing backdoor), is audited when granted and when ended, and is a posture finding while active.
//     It is a session of its own: the user's normal token is unchanged, and the elevation dies with demotion or disabling.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export const ROLES = ["viewer", "analyst", "approver", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = ["read", "cases.write", "runs.replay", "workflows.write", "hooks.write", "approvals.decide",
  "secrets.write", "audit.export", "tokens.self", "users.manage"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** The permission matrix. Change it only together with the matrix test, deliberately. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  viewer: ["read", "tokens.self"],
  analyst: ["read", "tokens.self", "cases.write", "runs.replay", "workflows.write"],
  approver: ["read", "tokens.self", "cases.write", "approvals.decide"],
  admin: PERMISSIONS,
};

export type Principal = { user_id: string; name: string; role: Role; permissions: Permission[]; token_id: string; kind: "api" | "session"; break_glass?: { reason: string; expires_at: number } };
export const BREAK_GLASS_MAX_MS = 3600_000;
export const BREAK_GLASS_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter((p) => p !== "users.manage");
const BREAK_GLASS_ROLES: readonly Role[] = ["analyst", "approver"];
type AuditLike = { append(actor: string, action: string, data: unknown): unknown };
type UserRow = { id: string; name: string; role: Role; pw_hash: string | null; disabled: number; created_at: number };
type TokenRow = { id: string; user_id: string; kind: "api" | "session"; secret_sha256: string; scopes_json: string; expires_at: number; revoked_at: number | null; last_used_at: number | null; name: string };

export const SESSION_TTL_MS = 12 * 3600_000;
export const MAX_TOKEN_TTL_MS = 365 * 24 * 3600_000;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;
const NAME_RE = /^[a-z0-9][a-z0-9._-]{1,39}$/;
const TOKEN_RE = /^hf_([a-z0-9]{16})_([A-Za-z0-9_-]{43})$/;
const DUMMY_HASH = `scrypt$${"00".repeat(16)}$${"00".repeat(32)}`;

export class AuthError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
function hashPassword(pw: string, salt = randomBytes(16)): string {
  return `scrypt$${salt.toString("hex")}$${scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex")}`;
}
function checkPassword(pw: string, stored: string): boolean {
  const [, saltHex, hashHex] = stored.split("$");
  const got = scryptSync(pw, Buffer.from(saltHex ?? "", "hex"), 32, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(hashHex ?? "", "hex");
  return want.length === got.length && timingSafeEqual(got, want);
}

/** Which permission a route needs. An unknown write needs `admin` (expressed as users.manage, which only admins hold). An
 *  unknown GET needs only `read`, so a GET that shows something sensitive must be listed below; admin_routes.test.ts makes
 *  every new route get a decision. */
export function permissionFor(method: string, path: string): Permission {
  const M = method.toUpperCase();
  if (M === "GET") {
    if (path === "/api/audit/export") return "audit.export";
    if (path === "/api/users" || path.startsWith("/api/users/")) return "users.manage";
    // SEC-14: the posture report is a ranked list of this install's weak points (open hooks, TLS gaps, lone approver): admin-only.
    if (path === "/api/posture") return "users.manage";
    // CELIA: the decision-chain integrity check is an audit read.
    if (path === "/api/celia/audit/verify") return "audit.export";
    // CELIA decisions/grants/lint show which actions and resources agents asked for; the on-call handoff is shared analyst text.
    if (/^\/api\/celia\/(decisions|grants|lint)$/.test(path) || path === "/api/handoff") return "cases.write";
    // AI-11/AI-16: the hunt and noise routes sweep the whole event store on the process ingress shares: analyst work, not viewer
    // data (the handlers demand cases.write too). The case brief only restates the case record, so it stays `read`.
    if (/^\/api\/events\/[^/]+\/hunt$/.test(path) || path === "/api/ai/noise") return "cases.write";
    // Which secrets are decoys (canaries) is the whole point of them: never readable by viewers.
    if (path === "/api/secrets/canaries" || /^\/api\/secrets\/[^/]+\/canary$/.test(path)) return "users.manage";
    // APP-11: the confirmed facts say which machines and accounts matter most: a map of the network.
    if (path === "/api/memory") return "users.manage";
    // Which workflows and packs each secret is limited to: names and limits only, but a list of what can reach what.
    if (path === "/api/secrets/limits") return "users.manage";
    return "read";
  }
  const rules: [string, RegExp, Permission][] = [
    ["POST", /^\/api\/approvals\/[^/]+$/, "approvals.decide"],
    ["POST", /^\/api\/events\/[^/]+\/replay$/, "runs.replay"],
    // AI-18: replaying a recorded agent step calls no model and no tool; it only audits whether the record is consistent.
    ["POST", /^\/api\/runs\/[^/]+\/steps\/[^/]+\/replay$/, "runs.replay"],
    // Rollback runs a finished run's undo actions (un-isolate, re-enable) with no approval step in between: deciding that an
    // action goes out is the approver's power, not the analyst's (a replay still passes the workflow's own approval gates).
    ["POST", /^\/api\/runs\/[^/]+\/rollback$/, "approvals.decide"],
    // "I checked" puts a warning away and sends nothing: analyst work. The handler also demands a signed-in person's session.
    ["POST", /^\/api\/runs\/[^/]+\/checked$/, "cases.write"],
    // Withdrawing an end-user task sends the waiting run down its "no answer" branch (which may act): same power as deciding.
    ["POST", /^\/api\/tasks\/[^/]+\/cancel$/, "approvals.decide"],
    ["POST", /^\/api\/dead-letters\/[^/]+\/requeue$/, "runs.replay"], // re-running a failed run is a replay; pack admin stays admin-only
    ["POST", /^\/api\/workflows(\/[^/]+(\/dry-run)?)?$/, "workflows.write"],
    ["PATCH", /^\/api\/workflows\/[^/]+$/, "workflows.write"],
    ["POST", /^\/api\/workflows\/[^/]+\/rollback$/, "workflows.write"], // saves an old definition as a NEW version, same gates
    ["POST", /^\/api\/templates\/[^/]+\/try$/, "workflows.write"], // a dry run against a fixture: stores nothing, sends nothing
    // "SANTO builds it for you": trying a draft is a dry run. Approving saves AND enables workflows in one press, so it has
    // no rule here and stays admin-only (the default); the handler also refuses anything but a signed-in person's session.
    ["POST", /^\/api\/hooks\/[^/]+\/drafts\/[^/]+\/try$/, "workflows.write"],
    ["POST", /^\/api\/templates\/[^/]+\/install$/, "hooks.write"], // creates a signed hook (+ a disabled workflow): the larger privilege
    // Data tables steer automation (watchlists, suppression windows): writing rows is as strong as editing the workflows that read them.
    ["POST", /^\/api\/tables(\/[^/]+\/rows)?$/, "workflows.write"],
    // An AI-drafted workflow is saved DISABLED under a fresh id; a person enabling it (readiness + taint gates) is the review.
    ["POST", /^\/api\/ai\/draft-workflow$/, "workflows.write"],
    // Connector generation preview: parses example calls and mock-tests the result on a throwaway loopback app. Writes nothing.
    // Installing the pack (POST /api/packs/install) adds an egress host and secrets: it falls through to admin-only.
    ["POST", /^\/api\/packs\/generate$/, "workflows.write"],
    // CELIA: asking the gate is not acting (it only answers and writes its own audit); analysts and the agents they run may ask.
    ["POST", /^\/api\/celia\/decide$/, "cases.write"],
    // ANA's request goes through CELIA decide and never executes. The decision/grant/lint reads show which actions and resources agents
    // asked for, so they are not viewer data. The on-call handoff note is shared analyst text (the handler also demands a human session).
    ["POST", /^\/api\/ana\/request$/, "cases.write"],
    // Asking ANA costs local compute and writes an audit row, so it is not for view-only accounts.
    ["POST", /^\/api\/ana\/chat$/, "cases.write"],
    ["PUT", /^\/api\/handoff$/, "cases.write"],
    // Issuing/revoking a grant is a human approval; the route itself also refuses the bootstrap and api tokens.
    ["POST", /^\/api\/celia\/grants(\/gr_[a-f0-9]+\/revoke)?$/, "approvals.decide"],
    ["POST", /^\/api\/cases(\/.*)?$/, "cases.write"],
    ["PATCH", /^\/api\/cases\/[^/]+$/, "cases.write"],
    ["POST", /^\/api\/hooks(\/[^/]+\/(rotate|test))?$/, "hooks.write"],
    ["PATCH", /^\/api\/hooks\/[^/]+$/, "hooks.write"],
    ["POST", /^\/api\/secrets$/, "secrets.write"],
    ["POST", /^\/api\/tokens$/, "tokens.self"],
    ["DELETE", /^\/api\/tokens\/[^/]+$/, "tokens.self"],
    // Break-glass: any signed-in user may ASK; Auth.breakGlass/endBreakGlass enforce the role, the session and the holder.
    ["POST", /^\/api\/break-glass$/, "tokens.self"],
    ["DELETE", /^\/api\/break-glass\/[^/]+$/, "tokens.self"],
  ];
  for (const [m, re, p] of rules) if (m === M && re.test(path)) return p;
  return "users.manage";
}

export function authorize(p: Principal | null, perm: Permission): boolean {
  return !!p && p.permissions.includes(perm);
}

/** Returns the reason an approval would violate separation of duties, or null when it is allowed. */
export function sodViolation(a: { separation_of_duties?: boolean; approver: string; triggered_by?: string | null; workflow_author?: string | null }): string | null {
  if (!a.separation_of_duties) return null;
  if (a.triggered_by && a.triggered_by === a.approver) return "separation_of_duties: you triggered this run";
  if (a.workflow_author && a.workflow_author === a.approver) return "separation_of_duties: you last edited this workflow";
  return null;
}

export class Auth {
  db: DatabaseSync; audit: AuditLike; now: () => number;
  private fails = new Map<string, number[]>();

  constructor(db: DatabaseSync, audit: AuditLike, now: () => number = Date.now) {
    this.db = db; this.audit = audit; this.now = now;
    db.exec(`
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, role TEXT NOT NULL, pw_hash TEXT, disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, name TEXT NOT NULL,
  secret_sha256 TEXT NOT NULL, scopes_json TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER, last_used_at INTEGER);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id);
CREATE TABLE IF NOT EXISTS break_glass (token_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);`);
  }

  private user(idOrName: string): UserRow | undefined {
    return this.db.prepare("SELECT * FROM users WHERE id=? OR name=?").get(idOrName, idOrName) as UserRow | undefined;
  }
  private activeAdmins(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND disabled=0").get() as { n: number }).n;
  }
  private need(by: Principal | null, perm: Permission) {
    if (!authorize(by, perm)) throw new AuthError("forbidden", `requires ${perm}`);
  }

  /** First admin when there are no users yet (bootstrap); afterwards requires users.manage. */
  createUser(by: Principal | null, a: { name: string; role: Role; password?: string }): { id: string } {
    const empty = (this.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n === 0;
    if (!(empty && by === null && a.role === "admin")) this.need(by, "users.manage");
    if (!NAME_RE.test(a.name)) throw new AuthError("invalid", "name must match [a-z0-9][a-z0-9._-]{1,39}");
    if (!(ROLES as readonly string[]).includes(a.role)) throw new AuthError("invalid", `role must be one of ${ROLES.join(", ")}`);
    if (a.password !== undefined && a.password.length < 12) throw new AuthError("invalid", "password must be at least 12 characters");
    if (this.user(a.name)) throw new AuthError("conflict", "user exists");
    const id = `usr_${randomBytes(8).toString("hex")}`;
    this.db.prepare("INSERT INTO users(id,name,role,pw_hash,disabled,created_at) VALUES(?,?,?,?,0,?)").run(id, a.name, a.role, a.password ? hashPassword(a.password) : null, this.now());
    this.audit.append(by ? `user:${by.name}` : "bootstrap", "user.created", { user: id, name: a.name, role: a.role });
    return { id };
  }

  setRole(by: Principal, userId: string, role: Role) {
    this.need(by, "users.manage");
    const u = this.user(userId);
    if (!u) throw new AuthError("not_found", "no such user");
    if (!(ROLES as readonly string[]).includes(role)) throw new AuthError("invalid", "bad role");
    if (u.role === "admin" && role !== "admin" && !u.disabled && this.activeAdmins() <= 1) throw new AuthError("last_admin", "cannot demote the last active admin");
    this.db.prepare("UPDATE users SET role=? WHERE id=?").run(role, u.id);
    this.audit.append(`user:${by.name}`, "user.role_changed", { user: u.id, from: u.role, to: role });
  }

  setDisabled(by: Principal, userId: string, disabled: boolean) {
    this.need(by, "users.manage");
    const u = this.user(userId);
    if (!u) throw new AuthError("not_found", "no such user");
    if (disabled && u.role === "admin" && !u.disabled && this.activeAdmins() <= 1) throw new AuthError("last_admin", "cannot disable the last active admin");
    this.db.prepare("UPDATE users SET disabled=? WHERE id=?").run(disabled ? 1 : 0, u.id);
    if (disabled) this.db.prepare("UPDATE tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").run(this.now(), u.id);
    this.audit.append(`user:${by.name}`, disabled ? "user.disabled" : "user.enabled", { user: u.id });
  }

  private issue(userId: string, kind: "api" | "session", name: string, scopes: Permission[], ttlMs: number): { id: string; token: string; expires_at: number } {
    const id = randomBytes(8).toString("hex");
    const secret = randomBytes(32).toString("base64url");
    const expires_at = this.now() + ttlMs;
    this.db.prepare("INSERT INTO tokens(id,user_id,kind,name,secret_sha256,scopes_json,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)")
      .run(id, userId, kind, name.slice(0, 80), sha256(secret), JSON.stringify(scopes), this.now(), expires_at);
    return { id, token: `hf_${id}_${secret}`, expires_at };
  }

  /** API token for the caller (or, for admins, any user). Scopes must be a subset of the target user's role. */
  createToken(by: Principal, a: { user_id?: string; name: string; scopes?: Permission[]; ttl_ms?: number }): { id: string; token: string; expires_at: number } {
    this.need(by, "tokens.self");
    const target = a.user_id ?? by.user_id;
    if (target !== by.user_id) this.need(by, "users.manage");
    if (by.kind === "api" && !authorize(by, "users.manage")) throw new AuthError("forbidden", "api tokens cannot mint tokens; sign in");
    const u = this.user(target);
    if (!u || u.disabled) throw new AuthError("not_found", "no such active user");
    const role = ROLE_PERMISSIONS[u.role];
    const scopes = a.scopes ?? [...role];
    const bad = scopes.filter((s) => !role.includes(s));
    if (bad.length) throw new AuthError("invalid", `scopes exceed role ${u.role}: ${bad.join(", ")}`);
    const ttl = Math.min(Math.max(a.ttl_ms ?? 90 * 24 * 3600_000, 60_000), MAX_TOKEN_TTL_MS);
    const t = this.issue(u.id, "api", a.name, scopes, ttl);
    this.audit.append(`user:${by.name}`, "token.created", { token: t.id, user: u.id, scopes, expires_at: t.expires_at });
    return t;
  }

  revokeToken(by: Principal, tokenId: string) {
    const t = this.db.prepare("SELECT * FROM tokens WHERE id=?").get(tokenId) as TokenRow | undefined;
    if (!t) throw new AuthError("not_found", "no such token");
    if (t.user_id !== by.user_id) this.need(by, "users.manage"); else this.need(by, "tokens.self");
    this.db.prepare("UPDATE tokens SET revoked_at=COALESCE(revoked_at, ?) WHERE id=?").run(this.now(), tokenId);
    this.audit.append(`user:${by.name}`, "token.revoked", { token: tokenId, user: t.user_id });
  }

  private throttled(key: string): boolean {
    const cut = this.now() - LOGIN_WINDOW_MS;
    if (this.fails.size > 10_000) for (const [k, v] of this.fails) if (!v.some((t) => t > cut)) this.fails.delete(k); // bounded under spraying
    const f = (this.fails.get(key) ?? []).filter((t) => t > cut);
    if (f.length) this.fails.set(key, f); else this.fails.delete(key);
    return f.length >= LOGIN_MAX_FAILURES;
  }
  private fail(key: string) { this.fails.set(key, [...(this.fails.get(key) ?? []), this.now()]); }

  /** Password login -> session token (12 h). Throttled per user name and per client address. */
  login(name: string, password: string, client = "unknown"): { token: string; expires_at: number } {
    const kn = `u:${name.toLowerCase()}`, kc = `c:${client}`;
    if (this.throttled(kn) || this.throttled(kc)) {
      this.audit.append("auth", "login.throttled", { name: name.slice(0, 40), client });
      throw new AuthError("throttled", "too many failed logins; try again later");
    }
    const u = this.user(name);
    const ok = checkPassword(password, u?.pw_hash ?? DUMMY_HASH) && !!u && !!u.pw_hash && !u.disabled;
    if (!ok) {
      this.fail(kn); this.fail(kc);
      this.audit.append("auth", "login.failed", { name: name.slice(0, 40), client });
      throw new AuthError("unauthorized", "bad credentials");
    }
    this.fails.delete(kn);
    const t = this.issue(u!.id, "session", "session", [...ROLE_PERMISSIONS[u!.role]], SESSION_TTL_MS);
    this.audit.append(`user:${u!.name}`, "login.succeeded", { token: t.id, client });
    return { token: t.token, expires_at: t.expires_at };
  }

  /** Break-glass: a time-boxed elevated session for a signed-in analyst/approver, with a reason. Returns the new token once. */
  breakGlass(by: Principal, reason: unknown, ttlMs = BREAK_GLASS_MAX_MS): { token: string; expires_at: number } {
    if (by.kind !== "session" || by.break_glass) throw new AuthError("forbidden", "break-glass needs a normal signed-in session (not an API token, not another elevation)");
    if (!BREAK_GLASS_ROLES.includes(by.role)) throw new AuthError("forbidden", `role ${by.role} cannot take break-glass`);
    if (typeof reason !== "string" || reason.trim().length < 10 || reason.length > 500) throw new AuthError("invalid", "reason must be 10..500 characters");
    const ttl = Math.min(Math.max(Math.round(ttlMs), 60_000), BREAK_GLASS_MAX_MS);
    const t = this.issue(by.user_id, "session", "break-glass", [...BREAK_GLASS_PERMISSIONS], ttl);
    this.db.prepare("INSERT INTO break_glass(token_id,user_id,reason,created_at,expires_at) VALUES(?,?,?,?,?)").run(t.id, by.user_id, reason.trim(), this.now(), t.expires_at);
    this.audit.append(`user:${by.name}`, "auth.break_glass", { token: t.id, user: by.user_id, role: by.role, reason: reason.trim(), expires_at: t.expires_at });
    return { token: t.token, expires_at: t.expires_at };
  }

  /** End an elevation early (its holder, or an admin). */
  endBreakGlass(by: Principal, tokenId: string) {
    const r = this.db.prepare("SELECT user_id FROM break_glass WHERE token_id=?").get(tokenId) as { user_id: string } | undefined;
    if (!r) throw new AuthError("not_found", "no such elevation");
    if (r.user_id !== by.user_id) this.need(by, "users.manage");
    this.db.prepare("UPDATE tokens SET revoked_at=COALESCE(revoked_at, ?) WHERE id=?").run(this.now(), tokenId);
    this.audit.append(`user:${by.name}`, "auth.break_glass_ended", { token: tokenId, user: r.user_id });
  }

  /** Elevations still usable now (for the posture check and the console). */
  activeBreakGlass(): { token_id: string; user_id: string; name: string; reason: string; expires_at: number }[] {
    return this.db.prepare(`SELECT b.token_id, b.user_id, u.name, b.reason, b.expires_at FROM break_glass b JOIN tokens t ON t.id=b.token_id JOIN users u ON u.id=b.user_id
      WHERE t.revoked_at IS NULL AND t.expires_at > ? AND u.disabled=0 AND u.role IN ('analyst','approver') ORDER BY b.expires_at`).all(this.now()) as { token_id: string; user_id: string; name: string; reason: string; expires_at: number }[];
  }

  logout(token: string) {
    const m = TOKEN_RE.exec(token);
    if (m) this.db.prepare("UPDATE tokens SET revoked_at=COALESCE(revoked_at, ?) WHERE id=? AND kind='session'").run(this.now(), m[1]!);
  }

  /** Bearer value -> principal, or null. Effective permissions = current role ∩ token scopes. Call it on EVERY request and
   *  never cache the principal: that is what makes demotion, disabling and revocation take effect immediately. */
  authenticate(bearer: string): Principal | null {
    const m = TOKEN_RE.exec(bearer);
    if (!m) return null;
    const t = this.db.prepare("SELECT * FROM tokens WHERE id=?").get(m[1]!) as TokenRow | undefined;
    const got = Buffer.from(sha256(m[2]!), "hex");
    const want = Buffer.from(t?.secret_sha256 ?? "00".repeat(32), "hex");
    if (!t || !timingSafeEqual(got, want)) return null;
    if (t.revoked_at !== null || t.expires_at <= this.now()) return null;
    const u = this.user(t.user_id);
    if (!u || u.disabled) return null;
    const scopes = JSON.parse(t.scopes_json) as Permission[];
    const bg = this.db.prepare("SELECT reason, expires_at FROM break_glass WHERE token_id=?").get(t.id) as { reason: string; expires_at: number } | undefined;
    // An elevation is honoured only while the user still holds a role that may take one (a demotion ends it at once).
    if (bg && !BREAK_GLASS_ROLES.includes(u.role)) return null;
    const permissions = bg ? BREAK_GLASS_PERMISSIONS.filter((p) => scopes.includes(p)) : ROLE_PERMISSIONS[u.role].filter((p) => scopes.includes(p));
    this.db.prepare("UPDATE tokens SET last_used_at=? WHERE id=?").run(this.now(), t.id);
    return { user_id: u.id, name: u.name, role: u.role, permissions, token_id: t.id, kind: t.kind, ...(bg ? { break_glass: { reason: bg.reason, expires_at: bg.expires_at } } : {}) };
  }

  listTokens(by: Principal, userId = by.user_id) {
    if (userId !== by.user_id) this.need(by, "users.manage");
    return this.db.prepare("SELECT id,kind,name,scopes_json,created_at,expires_at,revoked_at,last_used_at FROM tokens WHERE user_id=? ORDER BY created_at DESC").all(userId);
  }
}
