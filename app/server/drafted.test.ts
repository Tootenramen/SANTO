// "SANTO builds it for you" (Director, 2026-11-27, priority 3), from an empty install over the admin API: pick CrowdStrike,
// see the drafts, dry-run one with no key set and no real call, and approve once. The CrowdStrike here is a local stand-in:
// this proves what SANTO would send, not that the real service accepts it.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen, startAdmin, startIngress, signedHeaders, post } from "../tests/helpers.ts";

const BOOT = "bootstrap-token-for-this-test";
type Draft = { template_id: string; hash: string; workflow_id: string; steps: { id: string; type: string }[]; trigger: { hook: string }; readiness: { ready: boolean; problems: string[] }; samples: string[]; egress: { pack: string; hosts: string[]; verified: boolean; description: string }[] };

test("connect, drafts, dry run with no key, one approval by a signed-in person: nothing runs or is sent before it", async () => {
  const falcon: string[] = [];
  const mock = await listen((req, res) => {
    req.resume(); req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/oauth2/token") { res.end(JSON.stringify({ access_token: "tok", token_type: "Bearer", expires_in: 1799 })); return; }
      falcon.push(`${req.method} ${req.url}`);
      res.end(JSON.stringify({ resources: [], errors: [] }));
    });
  });
  const app = makeApp();
  const admin = await startAdmin(app, BOOT);
  const ingress = await startIngress(app);
  const as = (token: string) => async (method: string, path: string, body?: unknown) => {
    const r = await fetch(admin.url + path, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json() as Record<string, any> };
  };
  const boot = as(BOOT);
  const count = (table: string) => (app.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  try {
    const hook = (await boot("POST", "/api/hooks", { name: "CrowdStrike detections" })).json as { id: string; secret: string };

    const none = await boot("GET", `/api/hooks/${hook.id}/drafts`);
    assert.deepEqual([none.status, none.json.drafts], [200, []], "nothing connected, nothing drafted");
    assert.equal((await boot("GET", "/api/hooks/hk_nope/drafts")).status, 404);

    const picked = await boot("GET", `/api/hooks/${hook.id}/drafts?pack=crowdstrike&limit=20`);
    const draft = (picked.json.drafts as Draft[]).find((d) => d.template_id === "endpoint-isolation")!;
    assert.ok(draft, JSON.stringify(picked.json.drafts));
    const ids = (app.templates.get("endpoint-isolation")!.workflow.steps as { id: string }[]).map((s) => s.id);
    assert.deepEqual(draft.steps.map((s) => s.id), ids, "the steps shown are the template's, all of them");
    for (const id of ["triage", "kase", "approve", "contain", "ticket"]) assert.ok(ids.includes(id), id);
    assert.ok(ids.indexOf("approve") < ids.indexOf("contain"), "containment sits after its approval");
    assert.equal(draft.trigger.hook, hook.id);
    assert.equal(draft.readiness.ready, false);
    const falconPack = draft.egress.find((e) => e.pack === "crowdstrike")!;
    assert.ok(falconPack.hosts.includes("api.crowdstrike.com"));
    assert.equal(falconPack.verified, false);
    assert.match(falconPack.description, /^Built from public docs. Not tested against CrowdStrike./);

    // Dry run before any key exists: the whole path, labelled stand-ins, nothing sent, nothing stored.
    const tried = await boot("POST", `/api/hooks/${hook.id}/drafts/endpoint-isolation/try`, { fixture: draft.samples[0] });
    assert.equal(tried.status, 200, JSON.stringify(tried.json));
    assert.deepEqual([tried.json.outcome, tried.json.triggered, tried.json.hash], ["succeeded", true, draft.hash], JSON.stringify(tried.json));
    assert.deepEqual(tried.json.missing_secrets, ["FALCON_CLIENT_ID", "FALCON_CLIENT_SECRET", "TICKETS_URL"]);
    const steps = tried.json.steps as { id: string; status: string; note?: string; input?: any }[];
    const step = (sid: string) => steps.find((s) => s.id === sid)!;
    assert.deepEqual(["triage", "kase", "approve", "contain", "ticket"].map((s) => `${s}:${step(s).status}`), ["triage:succeeded", "kase:succeeded", "approve:would_wait", "contain:succeeded", "ticket:succeeded"]);
    assert.match(step("ticket").note!, /not sent \(dry run\); UNSET-SECRET-<name> stands for TICKETS_URL, not set/);
    assert.equal(step("ticket").input.url, "UNSET-SECRET-TICKETS_URL/api/tickets");
    // The same template's ordinary "Try" is unchanged: no stand-ins outside a draft's dry run.
    const plain = await app.tryTemplate("endpoint-isolation");
    assert.ok(plain.ok && plain.outcome === "failed" && /unknown secret/.test(plain.error ?? ""), JSON.stringify(plain));
    // A step that reads a reply the dry run never got says so.
    for (const s of steps.filter((x) => (draft.steps.find((d) => d.id === x.id) as { when?: string }).when?.includes("steps.contain.")))
      assert.match(s.note ?? "", /reads the reply of contain, which a dry run never gets/, s.id);
    assert.deepEqual([falcon.length, count("workflows"), count("runs"), count("cases")], [0, 0, 0, 0]);

    // Only a signed-in person approves: not the bootstrap token.
    const wanted = { drafts: [{ template_id: draft.template_id, hash: draft.hash }] };
    const byToken = await boot("POST", `/api/hooks/${hook.id}/drafts/approve`, wanted);
    assert.deepEqual([byToken.status, byToken.json.error], [403, "human_session_required"]);
    assert.equal((await boot("POST", "/api/users", { name: "dana", role: "admin", password: "correct horse battery staple" })).status, 201);
    const login = await post(`${admin.url}/api/login`, { name: "dana", password: "correct horse battery staple" });
    const dana = as(String(login.json.token));

    const early = await dana("POST", `/api/hooks/${hook.id}/drafts/approve`, wanted);
    assert.deepEqual([early.status, early.json.refused[0].reason], [409, "not_ready"]);
    assert.equal(count("workflows"), 0);

    // The keys and the CrowdStrike address are set. What was shown before pointed somewhere else, so it is refused.
    app.secrets.set("FALCON_CLIENT_ID", "fake-id-0123456789");
    app.secrets.set("FALCON_CLIENT_SECRET", "fake-secret-0123456789");
    app.secrets.set("TICKETS_URL", mock.url);
    assert.deepEqual(app.configurePack("crowdstrike", { config: { base_url: mock.url }, egress_hosts: [`127.0.0.1:${mock.port}`] }).errors, []);
    const stale = await dana("POST", `/api/hooks/${hook.id}/drafts/approve`, wanted);
    assert.deepEqual([stale.status, stale.json.refused[0].reason], [409, "changed"]);
    const shown = ((await dana("GET", `/api/hooks/${hook.id}/drafts?limit=20`)).json.drafts as Draft[]).find((d) => d.template_id === "endpoint-isolation")!;
    assert.notEqual(shown.hash, draft.hash);
    assert.equal(shown.readiness.ready, true, JSON.stringify(shown.readiness));

    // All or nothing: one wrong hash keeps the good one off too.
    const mixed = await dana("POST", `/api/hooks/${hook.id}/drafts/approve`, { drafts: [{ template_id: shown.template_id, hash: shown.hash }, { template_id: "ransomware-containment", hash: "0".repeat(64) }] });
    assert.deepEqual([mixed.status, count("workflows")], [409, 0]);

    const yes = await dana("POST", `/api/hooks/${hook.id}/drafts/approve`, { drafts: [{ template_id: shown.template_id, hash: shown.hash }] });
    assert.equal(yes.status, 200, JSON.stringify(yes.json));
    const row = app.db.prepare("SELECT enabled, json, updated_by FROM workflows WHERE id=?").get(shown.workflow_id) as { enabled: number; json: string; updated_by: string };
    assert.deepEqual([row.enabled, row.updated_by], [1, "dana"]);
    assert.deepEqual(JSON.parse(row.json).steps, shown.steps, "what was turned on is what was shown");
    const approved = app.db.prepare("SELECT actor, data_json FROM audit WHERE action='draft.approved'").all() as { actor: string; data_json: string }[];
    assert.deepEqual(approved.map((a) => [a.actor, JSON.parse(a.data_json).hash]), [["user:dana", shown.hash]]);
    assert.equal(falcon.length, 0, "approving sends nothing");
    const again = await dana("POST", `/api/hooks/${hook.id}/drafts/approve`, { drafts: [{ template_id: shown.template_id, hash: shown.hash }] });
    assert.equal(again.json.refused[0].reason, "already_installed");
    assert.ok(!((await dana("GET", `/api/hooks/${hook.id}/drafts?limit=20`)).json.drafts as Draft[]).some((d) => d.template_id === "endpoint-isolation"));

    // Now it works with no playbook written. Containment still waits for its own approval.
    const event = { hostname: "LT-0042", device_id: "dev-7f3a", detection: "Trojan dropper", description: "ransomware encrypted files; vssadmin delete shadows /all /quiet", user: "jo@example.com" };
    assert.equal((await post(`${ingress.url}/hook/${hook.id}`, event, signedHeaders(hook.secret, event))).status, 202);
    await app.engine.idle();
    assert.deepEqual([count("runs"), count("cases"), falcon.length], [1, 1, 0]);
    app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE status='pending'").get() as { id: string }).id, "approved", "dana");
    await app.engine.idle();
    assert.deepEqual(falcon, ["POST /devices/entities/devices-actions/v2?action_name=contain", "POST /api/tickets"]);
    assert.equal(app.audit.verify().ok, true);
  } finally { await admin.close(); await ingress.close(); await mock.close(); }
});
