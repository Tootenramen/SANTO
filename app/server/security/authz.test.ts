// SEC-1 tests (security lane): the permission matrix, scoped hashed tokens, sessions, login throttling, separation of duties.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { openDb, Audit } from "../store/db.ts";
import { Auth, AuthError, ROLES, PERMISSIONS, ROLE_PERMISSIONS, permissionFor, authorize, sodViolation, SESSION_TTL_MS, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS } from "./authz.ts";
import type { Principal, Role, Permission } from "./authz.ts";

const PW = "correct horse battery";
function setup() {
  const db = openDb(join(mkdtempSync(join(tmpdir(), "santo-auth-")), "a.db"));
  const audit = new Audit(db);
  let t = 1_800_000_000_000;
  const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const auth = new Auth(db, audit, clock.now);
  auth.createUser(null, { name: "root", role: "admin", password: PW });
  const root = auth.authenticate(auth.login("root", PW).token)!;
  const mk = (name: string, role: Role) => { auth.createUser(root, { name, role, password: PW }); return auth.authenticate(auth.login(name, PW).token)!; };
  return { db, audit, auth, clock, root, mk };
}
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof AuthError ? e.code : `other:${(e as Error).message}`; } };

test("authz: the permission matrix, exactly", () => {
  const Y = true, N = false;
  // rows: read, cases.write, runs.replay, workflows.write, hooks.write, approvals.decide, secrets.write, audit.export, tokens.self, users.manage
  const expected: Record<Role, boolean[]> = {
    viewer:   [Y, N, N, N, N, N, N, N, Y, N],
    analyst:  [Y, Y, Y, Y, N, N, N, N, Y, N],
    approver: [Y, Y, N, N, N, Y, N, N, Y, N],
    admin:    [Y, Y, Y, Y, Y, Y, Y, Y, Y, Y],
  };
  assert.deepEqual([...PERMISSIONS], ["read", "cases.write", "runs.replay", "workflows.write", "hooks.write", "approvals.decide", "secrets.write", "audit.export", "tokens.self", "users.manage"]);
  assert.deepEqual([...ROLES], ["viewer", "analyst", "approver", "admin"]);
  for (const r of ROLES) assert.deepEqual(PERMISSIONS.map((p) => ROLE_PERMISSIONS[r].includes(p)), expected[r], r);
  // and through real tokens, end to end
  const { mk, root } = setup();
  const who: Record<Role, Principal> = { viewer: mk("vera", "viewer"), analyst: mk("ana", "analyst"), approver: mk("apu", "approver"), admin: root };
  for (const r of ROLES) assert.deepEqual(PERMISSIONS.map((p) => authorize(who[r], p)), expected[r], `${r} via token`);
  assert.equal(authorize(null, "read"), false);
});

test("authz: every admin route maps to a permission; unknown routes need admin (deny by default)", () => {
  const table: [string, string, Permission][] = [
    ["GET", "/api/health", "read"], ["GET", "/api/runs", "read"], ["GET", "/api/audit", "read"], ["GET", "/api/secrets", "read"],
    ["GET", "/api/audit/export", "audit.export"], ["GET", "/api/users", "users.manage"], ["GET", "/api/users/usr_1/tokens", "users.manage"],
    ["POST", "/api/approvals/apr_ab12", "approvals.decide"], ["POST", "/api/events/evt_ab/replay", "runs.replay"],
    ["POST", "/api/workflows", "workflows.write"], ["PATCH", "/api/workflows/wf-1", "workflows.write"], ["POST", "/api/workflows/wf-1/dry-run", "workflows.write"],
    ["POST", "/api/hooks", "hooks.write"], ["PATCH", "/api/hooks/hk_1", "hooks.write"], ["POST", "/api/hooks/hk_1/rotate", "hooks.write"], ["POST", "/api/hooks/hk_1/test", "hooks.write"],
    ["POST", "/api/secrets", "secrets.write"], ["POST", "/api/cases", "cases.write"], ["PATCH", "/api/cases/case_1", "cases.write"],
    ["POST", "/api/tokens", "tokens.self"], ["DELETE", "/api/tokens/abc", "tokens.self"],
    ["POST", "/api/users", "users.manage"], ["DELETE", "/api/workflows/wf-1", "users.manage"], ["PUT", "/api/anything", "users.manage"],
    ["POST", "/api/dead-letters/run_ab12/requeue", "runs.replay"], ["PUT", "/api/packs/slack/config", "users.manage"], ["POST", "/api/packs/reload", "users.manage"],
    ["POST", "/api/dead-letters/run_ab12/requeue/x", "users.manage"], ["POST", "/api/approvals/apr_1/extra", "users.manage"], ["POST", "/api/secrets/x", "users.manage"], ["post", "/api/hooks", "hooks.write"],
    ["GET", "/api/templates", "read"], ["POST", "/api/templates/phish/try", "workflows.write"], ["POST", "/api/templates/phish/install", "hooks.write"],
    ["POST", "/api/templates/phish", "users.manage"],
    ["GET", "/api/posture", "users.manage"], ["GET", "/api/secrets/canaries", "users.manage"], ["GET", "/api/secrets/AWS_KEY/canary", "users.manage"],
    ["POST", "/api/secrets/AWS_KEY/canary", "users.manage"], ["GET", "/api/memory", "users.manage"], ["POST", "/api/memory", "users.manage"], ["GET", "/api/secrets/limits", "users.manage"],
    ["POST", "/api/break-glass", "tokens.self"], ["DELETE", "/api/break-glass/abcd", "tokens.self"], ["POST", "/api/break-glass/abcd", "users.manage"],
    // un-doing a finished run's actions is a decision to act: the approver's power; nothing longer matches
    ["POST", "/api/runs/run_ab/rollback", "approvals.decide"], ["POST", "/api/runs/run_ab/rollback/x", "users.manage"], ["GET", "/api/runs/run_ab/compensations", "read"],
    ["POST", "/api/tasks/tsk_0123456789abcdef/cancel", "approvals.decide"], ["POST", "/api/tasks/tsk_0123456789abcdef", "users.manage"], ["GET", "/api/runs/run_ab/tasks", "read"],
    ["GET", "/api/tables/watch", "read"], ["POST", "/api/tables", "workflows.write"], ["POST", "/api/tables/watch/rows", "workflows.write"],
    ["DELETE", "/api/tables/watch", "users.manage"], ["POST", "/api/workflows/simulate", "workflows.write"],
    ["POST", "/api/ai/draft-workflow", "workflows.write"], ["POST", "/api/packs/generate", "workflows.write"], ["POST", "/api/packs/install", "users.manage"], ["POST", "/api/workflows/wf-1/rollback", "workflows.write"], ["GET", "/api/workflows/wf-1/versions", "read"], ["POST", "/api/ai/other", "users.manage"], ["POST", "/api/tables/watch", "users.manage"], ["POST", "/api/templates/phish/install/x", "users.manage"],
  ];
  for (const [m, p, want] of table) assert.equal(permissionFor(m, p), want, `${m} ${p}`);
});

test("authz: tokens are stored hashed, shown once, and fail closed on any tampering", () => {
  const { auth, db, root } = setup();
  const t = auth.createToken(root, { name: "ci" });
  assert.match(t.token, /^hf_[a-z0-9]{16}_[A-Za-z0-9_-]{43}$/);
  const row = db.prepare("SELECT * FROM tokens WHERE id=?").get(t.id) as Record<string, string>;
  assert.equal(JSON.stringify(row).includes(t.token.split("_").slice(2).join("_")), false, "plaintext secret is not stored");
  assert.equal(row.secret_sha256!.length, 64);
  assert.equal(auth.authenticate(t.token)?.name, "root");
  const last = t.token.at(-1) === "A" ? "B" : "A";
  for (const bad of [t.token.slice(0, -1) + last, t.token.replace(/^hf_[a-z0-9]{16}/, "hf_0000000000000000"), t.token + "x", "", "Bearer " + t.token, t.token.toUpperCase()])
    assert.equal(auth.authenticate(bad), null, bad.slice(0, 30));
});

test("authz: scopes narrow a token; scopes beyond the role are refused; demotion applies to existing tokens at once", () => {
  const { auth, root, mk } = setup();
  const ana = mk("ana", "analyst");
  const ro = auth.createToken(ana, { name: "read-only", scopes: ["read"] });
  assert.deepEqual(auth.authenticate(ro.token)!.permissions, ["read"]);
  assert.equal(code(() => auth.createToken(ana, { name: "x", scopes: ["read", "secrets.write"] })), "invalid");
  const full = auth.createToken(ana, { name: "full" });
  assert.equal(authorize(auth.authenticate(full.token), "workflows.write"), true);
  auth.setRole(root, ana.user_id, "viewer");
  assert.deepEqual(auth.authenticate(full.token)!.permissions, ["read", "tokens.self"]);
});

test("authz: expiry, revocation, disabling a user, and logout all end access", () => {
  const { auth, root, mk, clock } = setup();
  const vera = mk("vera", "viewer");
  const short = auth.createToken(vera, { name: "short", ttl_ms: 60_000 });
  const keep = auth.createToken(vera, { name: "keep" });
  clock.advance(60_000);
  assert.equal(auth.authenticate(short.token), null, "expired exactly at expires_at");
  assert.ok(auth.authenticate(keep.token));
  auth.revokeToken(vera, keep.id);
  assert.equal(auth.authenticate(keep.token), null);
  const s = auth.login("vera", PW);
  assert.ok(auth.authenticate(s.token));
  clock.advance(SESSION_TTL_MS);
  assert.equal(auth.authenticate(s.token), null, "session expires after 12 h");
  const s2 = auth.login("vera", PW);
  auth.logout(s2.token);
  assert.equal(auth.authenticate(s2.token), null);
  const s3 = auth.login("vera", PW);
  auth.setDisabled(root, vera.user_id, true);
  assert.equal(auth.authenticate(s3.token), null);
  assert.equal(code(() => auth.login("vera", PW)), "unauthorized");
});

test("authz: privilege boundaries - no self-escalation, no cross-user token minting, api tokens cannot mint", () => {
  const { auth, root, mk } = setup();
  const ana = mk("ana", "analyst");
  const apu = mk("apu", "approver");
  assert.equal(code(() => auth.setRole(ana, ana.user_id, "admin")), "forbidden");
  assert.equal(code(() => auth.createUser(ana, { name: "eve", role: "admin", password: PW })), "forbidden");
  assert.equal(code(() => auth.createUser(null, { name: "eve", role: "admin", password: PW })), "forbidden", "bootstrap only while there are no users");
  assert.equal(code(() => auth.createToken(ana, { user_id: apu.user_id, name: "steal" })), "forbidden");
  assert.equal(code(() => auth.revokeToken(ana, apu.token_id)), "forbidden");
  assert.equal(code(() => auth.listTokens(ana, apu.user_id)), "forbidden");
  const api = auth.authenticate(auth.createToken(ana, { name: "api" }).token)!;
  assert.equal(code(() => auth.createToken(api, { name: "child" })), "forbidden");
  assert.equal(code(() => auth.createToken(root, { user_id: apu.user_id, name: "for-apu", scopes: ["approvals.decide"] })), "ok");
});

test("authz: the last active admin cannot be demoted or disabled", () => {
  const { auth, root, mk } = setup();
  assert.equal(code(() => auth.setRole(root, root.user_id, "viewer")), "last_admin");
  assert.equal(code(() => auth.setDisabled(root, root.user_id, true)), "last_admin");
  const ada = mk("ada", "admin");
  assert.equal(code(() => auth.setRole(ada, root.user_id, "viewer")), "ok", "fine once another admin exists");
  const rootNow = auth.authenticate(auth.login("root", PW).token)!; // principals are per request: re-authenticate after the change
  assert.equal(rootNow.role, "viewer");
  assert.equal(code(() => auth.setDisabled(rootNow, ada.user_id, true)), "forbidden", "root is a viewer now");
  assert.equal(code(() => auth.setDisabled(ada, ada.user_id, true)), "last_admin");
});

test("authz: login is throttled per user and per client, unknown users fail the same way, and it is audited", () => {
  const { auth, mk, clock, audit } = setup();
  mk("vera", "viewer");
  for (let i = 0; i < LOGIN_MAX_FAILURES; i++) assert.equal(code(() => auth.login("vera", "wrong password!!", "10.0.0.1")), "unauthorized");
  assert.equal(code(() => auth.login("vera", PW, "10.0.0.2")), "throttled", "the right password is refused while throttled");
  assert.equal(code(() => auth.login("nobody", PW, "10.0.0.9")), "unauthorized", "unknown user: same error as a wrong password");
  clock.advance(LOGIN_WINDOW_MS);
  assert.equal(code(() => auth.login("vera", PW, "10.0.0.2")), "ok", "window elapsed");
  for (let i = 0; i < LOGIN_MAX_FAILURES; i++) code(() => auth.login(`spray${i}`, "x".repeat(12), "10.6.6.6"));
  assert.equal(code(() => auth.login("vera", PW, "10.6.6.6")), "throttled", "a spraying client is throttled across user names");
  const actions = (audit.db.prepare("SELECT action FROM audit").all() as { action: string }[]).map((r) => r.action);
  assert.equal(actions.filter((a) => a === "login.failed").length, LOGIN_MAX_FAILURES * 2 + 1);
  assert.equal(actions.filter((a) => a === "login.throttled").length, 2);
  assert.equal(audit.verify().ok, true);
});

test("authz: separation of duties", () => {
  assert.equal(sodViolation({ separation_of_duties: false, approver: "ana", triggered_by: "ana" }), null);
  assert.match(sodViolation({ separation_of_duties: true, approver: "ana", triggered_by: "ana" })!, /triggered this run/);
  assert.match(sodViolation({ separation_of_duties: true, approver: "ana", triggered_by: null, workflow_author: "ana" })!, /last edited/);
  assert.equal(sodViolation({ separation_of_duties: true, approver: "apu", triggered_by: "ana", workflow_author: "ana" }), null);
  assert.equal(sodViolation({ separation_of_duties: true, approver: "apu", triggered_by: null, workflow_author: null }), null, "event-triggered run, unknown author");
});

test("authz: user input validation", () => {
  const { auth, root } = setup();
  assert.equal(code(() => auth.createUser(root, { name: "x|y", role: "viewer" })), "invalid");
  assert.equal(code(() => auth.createUser(root, { name: "ok-name", role: "superuser" as Role })), "invalid");
  assert.equal(code(() => auth.createUser(root, { name: "short-pw", role: "viewer", password: "short" })), "invalid");
  assert.equal(code(() => auth.createUser(root, { name: "root", role: "viewer" })), "conflict");
  assert.equal(code(() => auth.createUser(root, { name: "no-pw", role: "viewer" })), "ok");
  assert.equal(code(() => auth.login("no-pw", "")), "unauthorized", "a passwordless user cannot log in");
});
