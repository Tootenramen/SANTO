// Pins the permission every admin route requires (security lane). Routes are read from server/http/admin.ts itself, so a new route
// fails here until someone decides, in this table, which permission it needs. Changing a row is a deliberate security decision.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { permissionFor, ROLES, ROLE_PERMISSIONS } from "./authz.ts";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** "METHOD /api/path" with sample ids -> required permission. "public" = handled before authentication. */
const EXPECTED: Record<string, string> = {
  "POST /api/login": "public",
  "POST /api/logout": "authenticated",
  "GET /api/health": "read", "GET /api/stream": "read", "GET /api/me": "read", "GET /api/info": "read",
  "POST /api/users": "users.manage", "GET /api/users": "users.manage", "PATCH /api/users/usr_ab": "users.manage",
  "GET /api/tokens": "read", "POST /api/tokens": "tokens.self", "DELETE /api/tokens/ab": "tokens.self",
  "GET /api/sources": "read", "POST /api/sources": "users.manage", // a poll source makes outbound requests on a schedule: admin only
  "GET /api/hooks": "read", "POST /api/hooks": "hooks.write", "PATCH /api/hooks/hk_1": "hooks.write",
  "POST /api/hooks/hk_1/rotate": "hooks.write", "POST /api/hooks/hk_1/test": "hooks.write",
  "GET /api/hooks/hk_1/drafts": "read",
  "POST /api/hooks/hk_1/drafts/wf-1/try": "workflows.write", // a dry run, like a template's: sends nothing, stores nothing
  "POST /api/hooks/hk_1/drafts/approve": "users.manage", // saves and enables: admins only, and the handler demands a signed-in person
  "POST /api/ana/chat": "cases.write",
  "GET /api/events": "read", "GET /api/events/evt_ab": "read", "POST /api/events/evt_ab/replay": "runs.replay",
  "GET /api/workflows": "read", "POST /api/workflows": "workflows.write", "POST /api/workflows/dry-run": "workflows.write",
  "PATCH /api/workflows/wf-1": "workflows.write", "GET /api/workflows/wf-1/readiness": "read",
  "GET /api/templates": "read", "GET /api/templates/wf-1": "read", "POST /api/templates/wf-1/try": "workflows.write",
  "POST /api/templates/wf-1/install": "hooks.write", // creates a signed hook: admin-only today, like every hooks.write
  "GET /api/workflows/wf-1/versions": "read", "POST /api/workflows/wf-1/rollback": "workflows.write", // rollback saves a NEW version
  "GET /api/runs/run_ab/receipt": "read", "GET /api/metrics": "read",
  "POST /api/workflows/simulate": "workflows.write", // dry runs over stored events: sends nothing, creates no runs
  "POST /api/ai/draft-workflow": "workflows.write", // saved disabled; enabling is the human review
  "GET /api/tables": "read", "GET /api/tables/hk_1": "read", "POST /api/tables": "workflows.write",
  "POST /api/tables/hk_1/rows": "workflows.write", // rows steer automation (suppression, watchlists): as strong as a workflow edit
  "GET /api/runs": "read", "GET /api/runs/run_ab": "read", "GET /api/runs/run_ab/explain": "read", "GET /api/runs/run_ab/costs": "read",
  "GET /api/events/evt_ab/explain": "read", "GET /api/queue": "read",
  "GET /api/dead-letters": "read", "POST /api/dead-letters/run_ab/requeue": "runs.replay",
  "GET /api/approvals": "read", "POST /api/approvals/apr_ab": "approvals.decide",
  "GET /api/schedules": "read", "GET /api/cases": "read", "GET /api/cases/queue": "read", "POST /api/cases/case_ab/escalate": "cases.write", "GET /api/cases/case_ab": "read", "PATCH /api/cases/case_ab": "cases.write",
  "POST /api/cases/case_ab/comments": "cases.write", "POST /api/cases/case_ab/evidence": "cases.write",
  "POST /api/cases/case_ab/links": "cases.write", "POST /api/cases/case_ab/merge": "cases.write",
  "POST /api/packs/generate": "workflows.write", // preview + mock proof; writes nothing
  "POST /api/packs/install": "users.manage", // writes a pack file (egress host + secret names): admin only
  "GET /api/agents": "read",
  "GET /api/packs": "read", "PUT /api/packs/slack/config": "users.manage", "POST /api/packs/reload": "users.manage",
  // A7: the review summary (hosts, secret NAMES, ungated writes) is read; accepting a new publisher key is a trust decision.
  "GET /api/packs/slack": "read", "POST /api/packs/slack/repin": "users.manage",
  "GET /api/runs/run_ab/steps/wf-1/report": "read", // PAR-4 investigation report: the same data as the run view
  "POST /api/celia/decide": "cases.write", "GET /api/celia/audit/verify": "audit.export", // CELIA gate: asking is not acting; chain check is an audit read
  "POST /api/celia/grants": "approvals.decide", "POST /api/celia/grants/gr_0123456789abcdef/revoke": "approvals.decide", // a grant is a human approval
  "POST /api/ana/request": "cases.write", "GET /api/celia/decisions": "cases.write", "GET /api/celia/grants": "cases.write", "GET /api/celia/lint": "cases.write",
  "GET /api/handoff": "cases.write", // agent asks and CELIA reads are analyst data; the handoff handler also needs a human session
  "GET /api/posture": "users.manage", // SEC-14: a ranked map of this install's weak points is reconnaissance: admin-only
  // Reversible actions: undoing containment sends actions with no approval step in between, so it is the approver's decision.
  "POST /api/runs/run_ab/rollback": "approvals.decide", "GET /api/runs/run_ab/compensations": "read",
  "POST /api/runs/run_ab/checked": "cases.write", // puts a warning away, sends nothing; the handler also needs a person's own session
  // PAR-9 operator view of a run's end-user tasks (status/times, never the token) and withdrawing one (a decision, like rollback).
  // Break-glass: any signed-in user may ask; Auth enforces role, session and holder (breakglass.test.ts).
  "POST /api/break-glass": "tokens.self", "DELETE /api/break-glass/abcdefabcdef0123": "tokens.self",
  "GET /api/waiting": "read", // parked runs + what they wait on (no task token, no secret values)
  "GET /api/runs/run_ab/tasks": "read", "POST /api/tasks/tsk_0123456789abcdef/cancel": "approvals.decide",
  "GET /api/audit": "read", "GET /api/audit/verify": "read", "GET /api/audit/export": "audit.export", // admin-only: the whole chain
  "GET /api/secrets": "read", "POST /api/secrets": "secrets.write",
  // Whoever can widen or clear a limit decides what a secret is exposed to: admin-only, not `secrets.write`.
  "POST /api/secrets/SLACK_TOKEN/scopes": "users.manage", "GET /api/secrets/limits": "users.manage",
  // APP-11: the facts are a map of the network. Both writes also demand a signed-in person (memory_store.test.ts).
  "GET /api/memory": "users.manage", "POST /api/memory": "users.manage", "DELETE /api/memory/fct_0123456789abcdef": "users.manage",
  // Canaries: which secret is a decoy is the secret. Listing and marking are admin-only (never `read`).
  "GET /api/secrets/canaries": "users.manage", "POST /api/secrets/SLACK_TOKEN/canary": "users.manage",
  // AI-11/16/17/18. Hunt and noise sweep the whole store (analyst work); the brief restates the case record (read).
  "GET /api/events/evt_ab/hunt": "cases.write", "GET /api/ai/noise": "cases.write", "GET /api/cases/case_ab/brief": "read",
  "POST /api/runs/run_ab/steps/wf-1/replay": "runs.replay",
  "POST /api/cases": "cases.write", // APP-2: open a case from an event's offline answer; takes only the event id
  // APP-8: restates events a viewer can already list and open, writes nothing, and reads at most 2 MiB of new bodies per call.
  "GET /api/briefing": "read",
};

/** Routes declared in admin.ts, as "METHOD /path" with sample values substituted for each capture group. */
function routes(): string[] {
  const src = readFileSync(join(ROOT, "server", "http", "admin.ts"), "utf8");
  const out = new Set<string>();
  for (const m of src.matchAll(/path === "(\/api\/[^"]*)"(?: && req\.method === "([A-Z]+)")?/g)) out.add(`${m[2] ?? "GET"} ${m[1]}`);
  for (const m of src.matchAll(/m\(\/\^((?:\\\/[^/$]+)+)\$\/\)\)(?: && req\.method === "([A-Z]+)")?/g)) {
    const sample = m[1]!.replace(/\\\//g, "/").replace(/\((evt|run|apr|case|usr)_\[a-f0-9\]\+\)/g, "$1_ab").replace(/\(tsk_\[a-f0-9\]\{16\}\)/g, "tsk_0123456789abcdef").replace(/\(gr_\[a-f0-9\]\{16\}\)/g, "gr_0123456789abcdef").replace(/\(fct_\[a-f0-9\]\{16\}\)/g, "fct_0123456789abcdef").replace(/\(\[A-Za-z0-9_\]\{1,64\}\)/g, "SLACK_TOKEN").replace(/\(\[a-z0-9\]\{16\}\)/g, "abcdefabcdef0123").replace(/\(\[a-f0-9\]\+\)/g, "ab").replace(/\(\[a-z0-9_-\]\+\)/g, "wf-1")
      .replace(/\(\[a-z0-9_\]\+\)/g, (_s, _off: number, str: string) => (str.startsWith("/api/packs") ? "slack" : "hk_1"));
    out.add(`${m[2] ?? "GET"} ${sample}`);
  }
  return [...out].sort();
}

test("admin routes: every route in admin.ts has a pinned permission, and permissionFor agrees", () => {
  const found = routes();
  assert.ok(found.length >= 35, `found ${found.length} routes`);
  assert.deepEqual(found.filter((r) => !(r in EXPECTED)), [], "new admin route: decide its permission in EXPECTED");
  assert.deepEqual(Object.keys(EXPECTED).filter((r) => !found.includes(r)).sort(), [], "EXPECTED lists a route admin.ts no longer has");
  for (const r of found) {
    const want = EXPECTED[r]!;
    if (want === "public" || want === "authenticated") continue;
    const [method, path] = r.split(" ") as [string, string];
    assert.equal(permissionFor(method, path), want, r);
  }
});

test("admin routes: no mutating route needs only 'read', and admin-only routes stay admin-only", () => {
  for (const [r, want] of Object.entries(EXPECTED)) if (!r.startsWith("GET ") && !["public", "authenticated"].includes(want)) assert.notEqual(want, "read", r);
  for (const r of ["PUT /api/packs/slack/config", "POST /api/packs/reload", "POST /api/packs/slack/repin", "POST /api/users", "GET /api/secrets/canaries", "GET /api/posture"]) assert.equal(EXPECTED[r], "users.manage", r);
});

test("admin routes over HTTP: every role (and a narrowed API token) gets 403 exactly where the matrix says", async () => {
  const BOOT = "boot-token-000000000000";
  const app = makeApp({ dbPath: ":memory:" });
  const s = await startAdmin(app, BOOT);
  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${s.url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
    const text = await r.text();
    return { status: r.status, json: (() => { try { return JSON.parse(text) as Record<string, unknown>; } catch { return {}; } })() };
  };
  try {
    // The first user must be an admin (bootstrap token), and creating it retires the bootstrap token.
    const order = ["admin", ...ROLES.filter((r) => r !== "admin")] as const;
    const who: { label: string; token: string; perms: readonly string[] }[] = [];
    let adminSession = BOOT;
    for (const role of order) {
      assert.equal((await call(adminSession, "POST", "/api/users", { name: `u-${role}`, role, password: "correct horse battery" })).status, 201, role);
      const login = await fetch(`${s.url}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: `u-${role}`, password: "correct horse battery" }) });
      const token = ((await login.json()) as { token: string }).token;
      if (role === "admin") adminSession = token;
      who.push({ label: role, token, perms: ROLE_PERMISSIONS[role] });
    }
    assert.equal((await call(BOOT, "GET", "/api/me")).status, 401, "bootstrap token is retired once an admin exists");
    const ro = await call(adminSession, "POST", "/api/tokens", { name: "read-only", scopes: ["read"] });
    assert.equal(ro.status, 201);
    who.push({ label: "admin token scoped to read", token: String(ro.json.token), perms: ["read"] });

    let checked = 0;
    for (const [route, want] of Object.entries(EXPECTED)) {
      if (want === "public" || route === "POST /api/logout" || route === "GET /api/stream") continue; // stream is long-lived; its 403 is the same gate
      const [method, path] = route.split(" ") as [string, string];
      for (const w of who) {
        const r = await call(w.token, method, path);
        const allowed = want === "authenticated" || w.perms.includes(want);
        // The gate's 403 names the permission it wanted (`need`); a 403 without it is the handler's own rule (e.g. break-glass
        // refusing a viewer or an API token after the gate let the request through), which breakglass.test.ts pins.
        if (allowed) assert.ok(r.status !== 401 && !(r.status === 403 && r.json.need), `${w.label}: ${route} should pass the gate, got ${r.status} ${JSON.stringify(r.json).slice(0, 80)}`);
        else { assert.equal(r.status, 403, `${w.label}: ${route} must be forbidden`); assert.equal(r.json.need, want, route); }
        checked++;
      }
    }
    assert.ok(checked >= 200, `checked ${checked} (role, route) pairs`);
  } finally { await s.close(); }
});
