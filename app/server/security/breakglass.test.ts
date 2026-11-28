// IDEAS-security #3, break-glass: least privilege day to day, without blocking incident work at 3 a.m.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { openDb, Audit } from "../store/db.ts";
import { Auth, AuthError, BREAK_GLASS_MAX_MS, BREAK_GLASS_PERMISSIONS, PERMISSIONS, authorize } from "./authz.ts";
import type { Role } from "./authz.ts";
import { posture } from "./posture.ts";

const PW = "correct horse battery";
const REASON = "INC-4711: ransomware on web-01, admin on call unreachable";
function setup() {
  const db = openDb(join(mkdtempSync(join(tmpdir(), "santo-bg-")), "a.db"));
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

test("break-glass: an approver gets every permission but users.manage, for at most an hour, audited with the reason", () => {
  const { auth, mk, clock, db } = setup();
  const apu = mk("apu", "approver");
  assert.deepEqual([...BREAK_GLASS_PERMISSIONS], PERMISSIONS.filter((p) => p !== "users.manage"));
  const g = auth.breakGlass(apu, REASON, 10 * BREAK_GLASS_MAX_MS);
  assert.equal(g.expires_at, clock.now() + BREAK_GLASS_MAX_MS, "capped at one hour");
  const el = auth.authenticate(g.token)!;
  assert.deepEqual(PERMISSIONS.map((p) => authorize(el, p)), PERMISSIONS.map((p) => p !== "users.manage"));
  assert.deepEqual(el.break_glass, { reason: REASON, expires_at: g.expires_at });
  assert.equal(authorize(apu, "secrets.write"), false, "the normal session is unchanged");
  const row = db.prepare("SELECT actor, data_json FROM audit WHERE action='auth.break_glass'").get() as { actor: string; data_json: string };
  assert.equal(row.actor, "user:apu");
  assert.equal(JSON.parse(row.data_json).reason, REASON);
  clock.advance(BREAK_GLASS_MAX_MS);
  assert.equal(auth.authenticate(g.token), null, "expired");
});

test("break-glass: refused to viewers, admins, API tokens, an elevation itself, and without a real reason", () => {
  const { auth, mk, root } = setup();
  const vera = mk("vera", "viewer"), ana = mk("ana", "analyst");
  assert.equal(code(() => auth.breakGlass(vera, REASON)), "forbidden");
  assert.equal(code(() => auth.breakGlass(root, REASON)), "forbidden", "admins do not need it");
  const api = auth.authenticate(auth.createToken(ana, { name: "ci" }).token)!;
  assert.equal(code(() => auth.breakGlass(api, REASON)), "forbidden", "an API token cannot elevate");
  for (const bad of ["", "because", " ".repeat(20), 42, "x".repeat(501)]) assert.equal(code(() => auth.breakGlass(ana, bad)), "invalid", String(bad).slice(0, 10));
  const el = auth.authenticate(auth.breakGlass(ana, REASON).token)!;
  assert.equal(code(() => auth.breakGlass(el, REASON)), "forbidden", "no chaining");
});

test("break-glass: cannot be turned into a standing backdoor (no users, roles or elevated tokens)", () => {
  const { auth, mk, root } = setup();
  const ana = mk("ana", "analyst");
  const el = auth.authenticate(auth.breakGlass(ana, REASON).token)!;
  assert.equal(code(() => auth.createUser(el, { name: "backdoor", role: "admin", password: PW })), "forbidden");
  assert.equal(code(() => auth.setRole(el, ana.user_id, "admin")), "forbidden");
  assert.equal(code(() => auth.createToken(el, { name: "keep", scopes: ["secrets.write"] })), "invalid", "a minted token is bounded by the user's own role");
  const t = auth.createToken(el, { name: "own" });
  assert.equal(authorize(auth.authenticate(t.token), "secrets.write"), false, "a token minted while elevated has only the role's power");
  void root;
});

test("break-glass: ends early, on demotion and on disabling; posture reports it while active", () => {
  const { auth, mk, root, db, clock } = setup();
  const ana = mk("ana", "analyst"), apu = mk("apu", "approver");
  const a = auth.breakGlass(ana, REASON), b = auth.breakGlass(apu, REASON);
  const f = posture({ db, now: clock.now() }).findings.find((x) => x.id === "auth.break_glass_active");
  assert.equal(f?.severity, "high");
  assert.equal(f?.subjects?.length, 2);
  assert.equal(auth.activeBreakGlass().length, 2);
  auth.endBreakGlass(ana, auth.authenticate(a.token)!.token_id);
  assert.equal(auth.authenticate(a.token), null, "ended by its holder");
  assert.equal(code(() => auth.endBreakGlass(mk("vera", "viewer"), auth.authenticate(b.token)!.token_id)), "forbidden", "only the holder or an admin");
  auth.setRole(root, apu.user_id, "viewer");
  assert.equal(auth.authenticate(b.token), null, "a demotion ends the elevation at once");
  assert.deepEqual(auth.activeBreakGlass().map((x) => x.name), [], "a demoted holder no longer counts as elevated");
  const c = auth.breakGlass(mk("ann", "analyst"), REASON);
  auth.setDisabled(root, auth.authenticate(c.token)!.user_id, true);
  assert.equal(auth.authenticate(c.token), null);
  assert.equal(posture({ db, now: clock.now() }).findings.some((x) => x.id === "auth.break_glass_active"), false, "nothing active, no finding");
});
