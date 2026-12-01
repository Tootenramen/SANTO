// A person approves several independent response actions at once. One failing must not silently drop the others: each is
// failed in turn, every later one must still be sent, and the run must still END failed (engine `fail_at_end`). A notice
// that reports an action must stay quiet when that action failed. Replies are our own stand-ins; no live API was called.
import "./own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";
import type { FetchResult } from "../server/security/ssrf.ts";

const PACKS = join(import.meta.dirname, "..", "packs");
type Fixture = { name: string; event: unknown; decisions?: string[]; answer?: unknown; expire?: boolean; mocks?: { url_contains: string; status?: number; body?: unknown }[] };
type Template = { id: string; secrets: string[]; packs?: string[]; workflow: object; fixtures: Fixture[] };

// [template, the approved actions in order as [step id, part of its URL], then notices as [step id of the action they report, part of the notice's URL]]
const CHAINS: [string, [string, string][], [string, string][]][] = [
  ["ransomware-containment", [["contain", "/devices-actions/"], ["suspend", "/lifecycle/suspend"]], []],
  ["brute-force-login", [["block", "/firewall/access_rules/"], ["reset", "/lifecycle/reset_password"]], []],
  ["compromised-identity", [["suspend", "/lifecycle/suspend"], ["revoke", "/sessions/revoke"]], [["suspend", "chat-webhook-url"]]],
  ["mfa-fatigue", [["factors", "/lifecycle/reset_factors"], ["revoke", "/sessions/revoke"]], [["factors", "chat-webhook-url"]]],
  ["mailbox-forwarding-rule", [["revoke", "revokeSignInSessions"], ["delete_rule", "/inbox-rules/"]], []],
  ["employee-offboarding", [["suspend", "/lifecycle/suspend"], ["revoke", "/sessions/revoke"], ["files", "/datatransfer"], ["hardware", "tickets-url"]], []],
  ["offboarding-manager-handover", [["suspend", "/lifecycle/suspend"], ["revoke", "/sessions/revoke"], ["files_default", "/datatransfer"]], []],
];

const load = (id: string) => JSON.parse(readFileSync(join(import.meta.dirname, `${id}.json`), "utf8")) as Template;

/** Replays the template's first approved fixture (one that needs no typed answer) with the action matching `fail` returning 500. */
async function run(id: string, fail: string[]) {
  const t = load(id);
  const fx = t.fixtures.find((f) => f.answer === undefined && f.decisions?.length && f.decisions.every((d) => d === "approved"))!;
  const sent: string[] = [];
  let clock = 1_800_000_000_000;
  const fetcher = async (url: string): Promise<FetchResult> => {
    if (/\/oauth2\/(v2\.0\/)?token$/.test(new URL(url).pathname)) return { status: 200, headers: {}, body: Buffer.from('{"access_token":"tok","token_type":"Bearer","expires_in":3600}'), truncated: false };
    sent.push(url);
    const mock = fx.mocks?.find((m) => url.includes(m.url_contains));
    const failing = fail.some((f) => url.includes(f));
    return { status: failing ? 500 : mock?.status ?? 200, headers: {}, body: Buffer.from(JSON.stringify(failing ? {} : mock && "body" in mock ? mock.body : { ok: true })), truncated: false };
  };
  const app = makeApp({ key: Buffer.alloc(32, 7), fetcher: fetcher as never, packsDir: PACKS, publicUrl: "https://hooks.example.test", now: () => clock });
  const secrets = [...t.secrets, ...(t.packs ?? []).flatMap((p) => (JSON.parse(readFileSync(join(PACKS, `${p}.json`), "utf8")) as { secrets?: string[] }).secrets ?? [])];
  for (const n of secrets) app.secrets.set(n, n.endsWith("_URL") ? `https://${n.toLowerCase().replace(/_/g, "-")}.example.test` : `fake-${n.toLowerCase()}-0123456789`);
  const hook = app.createHook({ name: t.id, auth: "none" });
  assert.equal(app.saveWorkflow(JSON.parse(JSON.stringify(t.workflow).replace('"$HOOK"', JSON.stringify(hook.id)))).ok, true);
  const runId = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(fx.event)), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  if (fx.expire) { clock += 7 * 86_400_000; app.tick(); await app.engine.idle(); }
  for (;;) {
    const a = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(runId) as { id: string } | undefined;
    if (!a) break;
    app.engine.decide(a.id, "approved", "an");
    await app.engine.idle();
  }
  const r = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(runId) as { status: string; error: string | null };
  const steps = Object.fromEntries((app.db.prepare("SELECT step_id, status FROM run_steps WHERE run_id=? ORDER BY idx").all(runId) as { step_id: string; status: string }[]).map((s) => [s.step_id, s.status]));
  return { sent, status: r.status, error: r.error ?? "", steps };
}

for (const [id, actions, notices] of CHAINS) {
  test(`${id}: control, nothing fails: every approved action and notice is sent`, async () => {
    const r = await run(id, []);
    assert.equal(r.status, "succeeded", r.error);
    for (const [, url] of [...actions, ...notices]) assert.ok(r.sent.some((x) => x.includes(url)), `${url} sent: ${r.sent.join(" | ")}`);
  });
  for (const [i, [step, url]] of actions.entries()) {
    test(`${id}: ${step} fails: the later approved actions are still sent and the run ends failed`, async () => {
      const r = await run(id, [url]);
      assert.equal(r.status, "failed", "a failed approved action must never leave the run succeeded");
      assert.match(r.error, new RegExp(`(^|\\b)${step}: `), "the error names the step that failed");
      assert.equal(r.steps[step], "failed");
      for (const [later, laterUrl] of actions.slice(i + 1)) {
        assert.equal(r.steps[later], "succeeded", `${later} after a failed ${step}: ${r.error}`);
        assert.ok(r.sent.some((x) => x.includes(laterUrl)), `${later} sent`);
      }
      if (r.steps.unaccepted !== undefined) assert.equal(r.steps.unaccepted, "skipped", "a failed call has no reply to judge");
      for (const [reports, noticeUrl] of notices) {
        assert.equal(r.sent.some((x) => x.includes(noticeUrl)), reports !== step, `notice about ${reports} after ${step} failed`);
      }
    });
  }
  // The run's one error line is what the case note repeats: a later failure must not push an earlier one out of it.
  test(`${id}: every approved action fails: all are tried and the run's error names each one`, async () => {
    const r = await run(id, actions.map(([, url]) => url));
    assert.equal(r.status, "failed");
    for (const [step, url] of actions) {
      assert.ok(r.sent.some((x) => x.includes(url)), `${step} tried`);
      assert.match(r.error, new RegExp(`(^|\\b)${step}: `), `${step} named in: ${r.error}`);
    }
    for (const [, noticeUrl] of notices) assert.ok(!r.sent.some((x) => x.includes(noticeUrl)), "no notice of success");
  });
}
