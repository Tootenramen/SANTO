// A 2xx can still say no. Every shipped `accepted_when` rule is judged here against the reply it should accept and the ones
// it should not, including a reply that confirms FEWER targets than were asked for. A forward call that fails its rule is
// recorded `confirmed: false` (the step does not fail: the change may have happened); a reverse call that fails it is a
// failed rollback (rollback.test.ts). Replies are our own stand-ins. No pack is verified against its live API.
import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";
import type { Pack } from "../server/packs/packs.ts";
import type { FetchResult } from "../server/security/ssrf.ts";

const DIR = import.meta.dirname;
const load = (id: string) => JSON.parse(readFileSync(join(DIR, `${id}.json`), "utf8")) as Pack;
const two = { device_ids: ["d1", "d2"] }, agents = { agent_ids: ["123", "456"] };
const CS_OK = { resources: [{ id: "d1" }, { id: "d2" }], errors: [] };
const CS_NO: unknown[] = [{ resources: [{ id: "d1" }], errors: [] }, { resources: [], errors: [] }, { resources: [{ id: "d1" }, { id: "d2" }], errors: [{ code: 500, message: "x" }] }, {}];
const s1Threats = { threat_ids: ["123", "456"] };
const S1_OK = { data: { affected: 2 } };
const S1_NO: unknown[] = [{ data: { affected: 1 } }, { data: { affected: 0 } }, {}];
const SUCCESS_NO: unknown[] = [{ success: false, errors: [{ code: 1, message: "x" }] }, {}];
const SLACK_NO: unknown[] = [{ ok: false, error: "channel_not_found" }, {}];
const CF_RULE = "92f17202ed8bd63d69a66b86a49a8f6b";

type Row = { input: unknown; yes: unknown; no: unknown[] };
const RULES: Record<string, Row> = {
  "active_directory.disable_account": { input: { identity_id: "00104216-0539-4838-88b1-55baafdc296b", account_id: "256db173-930a-4991-9061-0d51a9a93ba5" }, yes: { value: { accountId: "256db173-930a-4991-9061-0d51a9a93ba5", correlationId: "c" } }, no: [{ value: { accountId: "other", correlationId: "c" } }, { value: { accountId: "256db173-930a-4991-9061-0d51a9a93ba5" } }, {}] },
  "active_directory.enable_account": { input: { identity_id: "00104216-0539-4838-88b1-55baafdc296b", account_id: "256db173-930a-4991-9061-0d51a9a93ba5" }, yes: { value: { accountId: "256db173-930a-4991-9061-0d51a9a93ba5", correlationId: "c" } }, no: [{ value: { accountId: "other", correlationId: "c" } }, { value: { accountId: "256db173-930a-4991-9061-0d51a9a93ba5" } }, {}] },
  "active_directory.force_password_reset": { input: { identity_id: "00104216-0539-4838-88b1-55baafdc296b", account_id: "256db173-930a-4991-9061-0d51a9a93ba5" }, yes: { value: { accountId: "256db173-930a-4991-9061-0d51a9a93ba5", correlationId: "c" } }, no: [{ value: { accountId: "other", correlationId: "c" } }, { value: { accountId: "256db173-930a-4991-9061-0d51a9a93ba5" } }, {}] },
  "crowdstrike.contain_host": { input: two, yes: CS_OK, no: CS_NO },
  "crowdstrike.lift_containment": { input: two, yes: CS_OK, no: CS_NO },
  "sentinelone.disconnect_agent": { input: agents, yes: S1_OK, no: S1_NO },
  "sentinelone.connect_agent": { input: agents, yes: S1_OK, no: S1_NO },
  "sentinelone.quarantine_threat": { input: s1Threats, yes: S1_OK, no: S1_NO },
  "sentinelone.unquarantine_threat": { input: s1Threats, yes: S1_OK, no: S1_NO },
  "sentinelone.kill_threat": { input: s1Threats, yes: S1_OK, no: S1_NO },
  "sentinelone.set_analyst_verdict": { input: { ...s1Threats, verdict: "suspicious" }, yes: S1_OK, no: S1_NO },
  "sentinelone.set_incident_status": { input: { ...s1Threats, status: "in_progress" }, yes: S1_OK, no: S1_NO },
  "sentinelone.add_threat_note": { input: { ...s1Threats, text: "t" }, yes: S1_OK, no: S1_NO },
  "cloudflare.block_ip": { input: { ip: "198.51.100.200", note: "n" }, yes: { success: true, result: { id: CF_RULE } }, no: SUCCESS_NO },
  "cloudflare.delete_rule": { input: { rule_id: CF_RULE }, yes: { success: true }, no: SUCCESS_NO },
  "slack.post_message": { input: { channel: "#soc", text: "t" }, yes: { ok: true }, no: SLACK_NO },
  "slack.lookup_user_by_email": { input: { email: "ana@example.com" }, yes: { ok: true, user: { id: "U1" } }, no: SLACK_NO },
  "slack.archive_channel": { input: { channel: "C0OLD" }, yes: { ok: true }, no: SLACK_NO },
  "entra_id.revoke_sessions": { input: { user: "dana@example.com" }, yes: { value: true }, no: [{ value: false }, {}] },
  "defender.isolate": { input: { machine_id: "a".repeat(40), comment: "c" }, yes: { id: "a1", status: "Pending" }, no: [{ id: "a1", status: "Failed" }, { id: "a1", status: "Cancelled" }, {}] },
  "defender.unisolate": { input: { machine_id: "a".repeat(40), comment: "c" }, yes: { id: "a2", status: "Succeeded" }, no: [{ id: "a2", status: "TimeOut" }, {}] },
  "linear.create_issue": { input: { team_id: "t", title: "x" }, yes: { data: { issueCreate: { success: true, issue: { id: "i" } } } }, no: [{ errors: [{ message: "Entity not found" }] }, { data: { issueCreate: { success: false } } }, {}] },
};

test("every shipped accepted_when rule has its replies listed here", () => {
  const declared = readdirSync(DIR).filter((n) => n.endsWith(".json")).flatMap((f) => {
    const p = load(f.slice(0, -5));
    return Object.entries(p.actions).filter(([, a]) => a.accepted_when !== undefined).map(([n]) => `${p.id}.${n}`);
  });
  assert.deepEqual(declared.sort(), Object.keys(RULES).sort());
});

for (const [ref, row] of Object.entries(RULES)) test(`${ref}: a full reply is confirmed; a refusal or a short one is recorded as not confirmed`, async () => {
  const pack = load(ref.split(".")[0]!);
  let reply: unknown;
  const fetcher = async (url: string): Promise<FetchResult> => ({ status: 200, headers: {}, truncated: false,
    body: Buffer.from(JSON.stringify(/\/oauth2\/(v2\.0\/)?token$/.test(new URL(url).pathname) ? { access_token: "tok", token_type: "Bearer", expires_in: 3600 } : reply)) });
  const app = makeApp({ fetcher: fetcher as never, packsDir: DIR });
  for (const s of pack.secrets ?? []) app.secrets.set(s, `fake-${s.toLowerCase()}-0123456789`);
  const ask = async (body: unknown) => {
    reply = body;
    const r = await app.engine.invokeAction(ref, row.input, { run: "run_t", step: "act" });
    return (r.record as { confirmed?: boolean }).confirmed;
  };
  const audited = () => (app.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action='action.unconfirmed'").get() as { n: number }).n;
  assert.equal(await ask(row.yes), undefined, "the accepting reply carries no flag");
  assert.equal(audited(), 0);
  for (const [i, body] of row.no.entries()) {
    assert.equal(await ask(body), false, `not accepted: ${JSON.stringify(body)}`);
    assert.equal(audited(), i + 1);
  }
});
