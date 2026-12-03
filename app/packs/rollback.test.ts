// The shipped packs' reversible actions (CORE-14). For each declared pair: a real run calls the action against a local mock,
// rollback calls the reverse, and the exact reverse request is asserted. A call the vendor refused records nothing to undo.
// This proves what the platform would send; no pack is verified against its live API.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, listen } from "../tests/helpers.ts";
import type { Pack } from "../server/packs/packs.ts";

const DIR = import.meta.dirname;
const load = (id: string) => JSON.parse(readFileSync(join(DIR, `${id}.json`), "utf8")) as Pack;
const MACHINE = "a".repeat(40);
const RULE_ID = "92f17202ed8bd63d69a66b86a49a8f6b";

type Pair = { pack: string; action: string; input: unknown; reply?: unknown; undo: { method: string; url: string; body: string | Record<string, unknown> } };

const PAIRS: Pair[] = [
  { pack: "cortex_xdr", action: "isolate_endpoint", input: { endpoint_id: "ep-0001" }, reply: { reply: { action_id: 55, status: 1, endpoints_count: 1 } }, undo: { method: "POST", url: "/public_api/v1/endpoints/unisolate", body: { request_data: { endpoint_id: "ep-0001" } } } },
  { pack: "fortigate", action: "create_address", input: { ip: "203.0.113.7" }, reply: { status: "success", http_status: 200 }, undo: { method: "DELETE", url: "/api/v2/cmdb/firewall/address/santo-block-203.0.113.7?vdom=root", body: "" } },
  { pack: "fortigate", action: "add_group_member", input: { group: "santo-blocklist", name: "santo-block-203.0.113.7" }, reply: { status: "success", http_status: 200 }, undo: { method: "DELETE", url: "/api/v2/cmdb/firewall/addrgrp/santo-blocklist/member/santo-block-203.0.113.7?vdom=root", body: "" } },
  { pack: "zscaler", action: "block_urls", input: { urls: ["bad.example.test"] }, undo: { method: "POST", url: "/zia/api/v1/security/advanced/blacklistUrls?action=REMOVE_FROM_LIST", body: { blacklistUrls: ["bad.example.test"] } } },
  { pack: "zscaler", action: "add_category_urls", input: { category_id: "CUSTOM_01", category_name: "n", urls: ["bad.example.test"] }, reply: { id: "CUSTOM_01", urls: [] }, undo: { method: "PUT", url: "/zia/api/v1/urlCategories/CUSTOM_01?action=REMOVE_FROM_LIST", body: { configuredName: "n", urls: ["bad.example.test"] } } },

  { pack: "active_directory", action: "disable_account", input: { identity_id: "00104216-0539-4838-88b1-55baafdc296b", account_id: "256db173-930a-4991-9061-0d51a9a93ba5" }, reply: { value: { accountId: "256db173-930a-4991-9061-0d51a9a93ba5", correlationId: "c" } },
    undo: { method: "POST", url: "/v1.0/security/identities/identityAccounts/00104216-0539-4838-88b1-55baafdc296b/invokeAction", body: { accountId: "256db173-930a-4991-9061-0d51a9a93ba5", action: "enable", identityProvider: "activeDirectory" } } },
  // aws_iam.deactivate_access_key declares none on purpose: see "Rollback" in README.md. The test below keeps it that way.
  { pack: "cloudflare", action: "block_ip", input: { ip: "198.51.100.200", note: "n" }, reply: { success: true, result: { id: RULE_ID } },
    undo: { method: "DELETE", url: `/client/v4/accounts/your-account-id/firewall/access_rules/rules/${RULE_ID}`, body: "" } },
  { pack: "crowdstrike", action: "contain_host", input: { device_ids: ["d1", "d2"] }, reply: { resources: [{ id: "d1" }, { id: "d2" }], errors: [] },
    undo: { method: "POST", url: "/devices/entities/devices-actions/v2?action_name=lift_containment", body: { ids: ["d1", "d2"] } } },
  { pack: "defender", action: "isolate", input: { machine_id: MACHINE, comment: "c" }, reply: { id: "act-1", status: "Pending" },
    undo: { method: "POST", url: `/api/machines/${MACHINE}/unisolate`, body: { Comment: "Rollback of an isolation made by SANTO" } } },
  { pack: "okta", action: "suspend_user", input: { user_id: "00uKIM01" },
    undo: { method: "POST", url: "/api/v1/users/00uKIM01/lifecycle/unsuspend", body: "" } },
  { pack: "sentinelone", action: "disconnect_agent", input: { agent_ids: ["123", "456"] }, reply: { data: { affected: 2 } },
    undo: { method: "POST", url: "/web/api/v2.1/agents/actions/connect", body: { filter: { ids: ["123", "456"] } } } },
  { pack: "sentinelone", action: "quarantine_threat", input: { threat_ids: ["123", "456"] }, reply: { data: { affected: 2 } },
    undo: { method: "POST", url: "/web/api/v2.1/threats/mitigate/un-quarantine", body: { filter: { ids: ["123", "456"] } } } },
];

test("the pairs tested here are exactly the ones the packs declare, and every reverse waits for approval as a workflow step", () => {
  const declared: string[] = [];
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json"))) {
    const p = load(f.slice(0, -5));
    for (const [name, a] of Object.entries(p.actions)) {
      if (!a.undo) continue;
      declared.push(`${p.id}.${name}`);
      assert.equal(a.requires_approval, true, `${p.id}.${name}: the forward action is gated`);
      assert.equal(p.actions[a.undo.action]!.requires_approval, true, `${p.id}.${a.undo.action}: the reverse is gated too`);
      assert.match(a.description ?? "", /A run rollback /, `${p.id}.${name}: says what a rollback will do`);
    }
  }
  assert.deepEqual(declared.sort(), PAIRS.map((p) => `${p.pack}.${p.action}`).sort());
});

async function runPair(pair: Pair, status: number, undoReply?: unknown) {
  const p = load(pair.pack);
  const seen: { method: string; url: string; body: string }[] = [];
  const mock = await listen((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (/\/oauth2\/(v2\.0\/|v1\/)?token$/.test(req.url ?? "")) { res.end(JSON.stringify({ access_token: "tok", token_type: "Bearer", expires_in: 3600 })); return; }
      seen.push({ method: req.method ?? "", url: req.url ?? "", body: b });
      res.statusCode = status; res.end(JSON.stringify((seen.length > 1 ? undoReply : undefined) ?? pair.reply ?? {}));
    });
  });
  const app = makeApp({ packsDir: DIR });
  for (const s of p.secrets ?? []) app.secrets.set(s, `fake-${s.toLowerCase()}-0123456789`);
  const bases = Object.fromEntries(Object.keys(p.config ?? {}).filter((k) => k.endsWith("_base") || k === "base_url").map((k) => [k, mock.url]));
  assert.deepEqual(app.configurePack(p.id, { config: { ...(p.config ?? {}), ...bases }, egress_hosts: [`127.0.0.1:${mock.port}`] }).errors, []);
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
    { id: "ask", type: "approval", message: "go?" }, { id: "act", type: "action", action: `${pair.pack}.${pair.action}`, input: pair.input },
  ] }).errors, []);
  const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const apr = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string };
  app.engine.decide(apr.id, "approved", "dana");
  await app.engine.idle();
  const state = (app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status;
  return { app, mock, seen, run, state };
}

for (const pair of PAIRS) {
  test(`${pair.pack}.${pair.action}: rollback sends exactly the reverse request`, async () => {
    const { app, mock, seen, run, state } = await runPair(pair, 200);
    try {
      assert.equal(state, "succeeded");
      assert.equal(seen.length, 1, "nothing is reversed until a person asks");
      const r = await app.engine.rollbackRun(run, "erin", "false positive");
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(seen.length, 2);
      const sent = seen[1]!;
      assert.equal(sent.method, pair.undo.method);
      assert.equal(sent.url, pair.undo.url);
      if (typeof pair.undo.body === "string") assert.equal(sent.body, pair.undo.body);
      else assert.deepEqual(JSON.parse(sent.body), pair.undo.body);
    } finally { await mock.close(); }
  });

  test(`${pair.pack}.${pair.action}: a refused call leaves nothing to roll back`, async () => {
    const { app, mock, seen, run, state } = await runPair(pair, 400);
    try {
      assert.equal(state, "failed");
      const r = await app.engine.rollbackRun(run, "erin", "check");
      assert.deepEqual([r.ok, r.error], [false, "nothing to roll back"]);
      assert.equal(seen.length, 1);
    } finally { await mock.close(); }
  });
}

test("cloudflare: a 200 reply without a rule id keeps the run's result and makes the rollback fail visibly, sending nothing", async () => {
  const { app, mock, seen, run, state } = await runPair({ ...PAIRS.find((p) => p.pack === "cloudflare")!, reply: { success: true, result: {} } }, 200);
  try {
    assert.equal(state, "succeeded", "the block was made: the step must not read as failed");
    const r = await app.engine.rollbackRun(run, "erin", "check");
    assert.equal(r.ok, false);
    assert.match(r.results?.[0]?.error ?? "", /input_invalid/);
    assert.equal(seen.length, 1);
  } finally { await mock.close(); }
});

// A service can answer 200 to the reverse call and still not do it. Where its reply says so, the rollback must not read as
// done: it is recorded as failed, so a person is told and can try again. [pack, the refusing reply]
const REFUSALS: [string, unknown][] = [
  ["defender", { id: "act-2", status: "Failed" }],
  ["defender", {}],
  ["sentinelone", { data: { affected: 1 } }], // two were asked for
  ["crowdstrike", { resources: [{ id: "d1" }], errors: [] }], // two were asked for
  ["sentinelone", { data: { affected: 0 } }], // the filter matched no agent: nothing was reconnected
  ["sentinelone", {}],
  ["cloudflare", { success: false, errors: [{ code: 10000, message: "not removed" }] }],
  ["cloudflare", {}],
];
for (const [id, refusal] of REFUSALS) test(`${id}: a 200 reply of ${JSON.stringify(refusal)} to the reverse call is a failed rollback that can be retried`, async () => {
  const { app, mock, seen, run, state } = await runPair(PAIRS.find((p) => p.pack === id)!, 200, refusal);
  try {
    assert.equal(state, "succeeded");
    for (const attempt of [1, 2]) {
      const r = await app.engine.rollbackRun(run, "erin", "check");
      assert.equal(r.ok, false);
      assert.equal(r.results?.[0]?.status, "failed");
      assert.match(r.results?.[0]?.error ?? "", /undo_not_accepted/);
      assert.equal(seen.length, 1 + attempt, "the retry really sends the reverse call again");
    }
  } finally { await mock.close(); }
});
