// A page, chat post or ticket sent BEFORE the approval is a notice: if that service is down, the response must still be
// offered to a person. Each notice is failed here; the approval must still be asked, the approved calls must still be
// sent, and the run must END failed so the lost notice is seen. Replies are our own stand-ins; no live API was called.
// Not covered on purpose: lookups the decision rests on, and access-request-requester-check, whose approval GRANTS access
// (stopping is the safe side there).
import "./own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";
import type { FetchResult } from "../server/security/ssrf.ts";

const PACKS = join(import.meta.dirname, "..", "packs");
type Fixture = { name: string; event: unknown; decisions?: string[]; answer?: unknown; expire?: boolean; expect: { steps: Record<string, string> }; mocks?: { url_contains: string; status?: number; body?: unknown }[] };
type Step = { id: string; type: string; summary?: string };
type Template = { id: string; secrets: string[]; packs?: string[]; workflow: { steps: Step[] }; fixtures: Fixture[] };

// [template, the notices before the approval as [step id, what the card says when it failed]]
const NOTICES: [string, [string, string][]][] = [
  ["aws-key-exposed", [["page", "On-call page failed"]]],
  ["browser-credential-theft", [["tell", "Slack notice not confirmed"]]],
  ["cloud-audit-disabled", [["page", "On-call page failed"]]],
  ["cloud-cryptomining", [["tell", "Chat notice failed"]]],
  ["customer-data-incident-notice", [["legal", "Legal notice failed"], ["ticket", "Support ticket failed"]]],
  ["ddos-status-page", [["issue", "Tracking issue failed"]]],
  ["edr-sensor-tampered", [["page", "On-call page failed"]]],
  ["exfil-personal-web-storage", [["tell", "Slack notice not confirmed"]]],
  ["honeytoken-tripped", [["page", "On-call page failed"]]],
  ["lateral-movement-fanout", [["page", "On-call page failed"]]],
  ["mass-cloud-deletion", [["page", "On-call page failed"]]],
  ["offboarding-manager-handover", [["notify", "Message to the manager failed"]]],
  ["persistence-new-service", [["tell", "Slack notice not confirmed"]]],
  ["phish-reporter-feedback", [["log_verdict", "Verdict log failed"], ["awareness", "Awareness webhook failed"]]],
  ["ransomware-containment", [["page", "On-call page failed"]]],
  ["waf-block-spike", [["tell", "Chat notice failed"]]],
  ["workspace-suspicious-login", [["page", "On-call alert failed"]]],
];

const load = (id: string) => JSON.parse(readFileSync(join(import.meta.dirname, `${id}.json`), "utf8")) as Template;
const isToken = (url: string) => /\/oauth2\/(v2\.0\/)?token$/.test(new URL(url).pathname);

/** Replays an approved fixture in which every notice ran. With `down`, every call made before the first approval returns 500. */
async function run(id: string, notices: string[], down: boolean) {
  const t = load(id);
  const fx = t.fixtures.find((f) => f.decisions?.length && f.decisions.every((d) => d === "approved") && notices.every((n) => f.expect.steps[n] === "succeeded"))!;
  assert.ok(fx, `${id}: no approved fixture in which ${notices.join(", ")} ran`);
  const before: string[] = [], after: string[] = [];
  let decided = false;
  let clock = 1_800_000_000_000;
  const fetcher = async (url: string): Promise<FetchResult> => {
    if (isToken(url)) return { status: 200, headers: {}, body: Buffer.from('{"access_token":"tok","token_type":"Bearer","expires_in":3600}'), truncated: false };
    (decided ? after : before).push(url);
    const mock = fx.mocks?.find((m) => url.includes(m.url_contains));
    const failing = down && !decided;
    return { status: failing ? 500 : mock?.status ?? 200, headers: {}, body: Buffer.from(JSON.stringify(failing ? {} : mock && "body" in mock ? mock.body : { ok: true })), truncated: false };
  };
  const app = makeApp({ key: Buffer.alloc(32, 7), fetcher: fetcher as never, packsDir: PACKS, publicUrl: "https://hooks.example.test", now: () => clock });
  const secrets = [...t.secrets, ...(t.packs ?? []).flatMap((p) => (JSON.parse(readFileSync(join(PACKS, `${p}.json`), "utf8")) as { secrets?: string[] }).secrets ?? [])];
  for (const n of secrets) app.secrets.set(n, n.endsWith("_URL") ? `https://${n.toLowerCase().replace(/_/g, "-")}.example.test` : `fake-${n.toLowerCase()}-0123456789`);
  const hook = app.createHook({ name: t.id, auth: "none" });
  assert.equal(app.saveWorkflow(JSON.parse(JSON.stringify(t.workflow).replace('"$HOOK"', JSON.stringify(hook.id)))).ok, true);
  const runId = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(fx.event)), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  // A question nobody answers has to be waited out before the approval appears; `waited` records that time had to pass.
  const pending = () => app.db.prepare("SELECT id, message FROM approvals WHERE run_id=? AND status='pending'").get(runId) as { id: string; message: string } | undefined;
  const waited = !pending();
  if (waited) { clock += 7 * 86_400_000; app.tick(); await app.engine.idle(); }
  const cards: string[] = [];
  for (;;) {
    const a = pending();
    if (!a) break;
    cards.push(a.message);
    decided = true;
    app.engine.decide(a.id, "approved", "an");
    await app.engine.idle();
  }
  const r = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(runId) as { status: string; error: string | null };
  const steps = Object.fromEntries((app.db.prepare("SELECT step_id, status FROM run_steps WHERE run_id=? ORDER BY idx").all(runId) as { step_id: string; status: string }[]).map((s) => [s.step_id, s.status]));
  return { before, after, cards, waited, status: r.status, error: r.error ?? "", steps };
}

for (const [id, rows] of NOTICES) {
  const notices = rows.map(([n]) => n);
  test(`${id}: control: the notices go out, the approval is asked and the approved call is sent`, async () => {
    const r = await run(id, notices, false);
    assert.equal(r.status, "succeeded", r.error);
    assert.equal(r.before.length, notices.length, `only the notices are sent before the approval: ${r.before.join(" | ")}`);
    assert.ok(r.cards.length >= 1);
    assert.ok(r.after.length >= 1, "the approved call is sent");
    for (const [, label] of rows) assert.ok(r.cards[0]!.includes(`${label}: false`), r.cards[0]);
  });
  test(`${id}: every notice service is down: the approval is still asked and says so, and the run ends failed`, async () => {
    const control = await run(id, notices, false);
    const r = await run(id, notices, true);
    assert.ok(r.cards.length >= 1, `approval never asked: ${r.error}`);
    for (const [, label] of rows) assert.ok(r.cards[0]!.includes(`${label}: true`), r.cards[0]);
    assert.deepEqual(r.after, control.after, "the same approved calls are sent as when nothing is down");
    assert.equal(r.status, "failed", "a lost notice must not leave the run succeeded");
    for (const n of notices) {
      assert.equal(r.steps[n], "failed");
      assert.match(r.error, new RegExp(`(^|\\b)${n}: `), `${n} named in: ${r.error}`);
    }
  });
}

// The manager never got the link, so waiting for the answer would only keep the leaver's account open until it times out.
test("offboarding-manager-handover: an undelivered question is not waited for: the approval is asked at once", async () => {
  const t = await run("offboarding-manager-handover", ["notify"], false);
  assert.equal(t.waited, true, "control: with the question delivered, the run waits for the answer");
  const r = await run("offboarding-manager-handover", ["notify"], true);
  assert.equal(r.waited, false, r.error);
  assert.equal(r.steps.answer, "skipped");
  assert.equal(r.steps.files_default, "succeeded", "files go to the manager, as when nobody answers");
});

// The same fault one step earlier: a ticket or page sent BEFORE the case. If it fails, SANTO's own record of the alert must
// still be written. [template, fixture, event fields changed, notices that run, the case step]
const BEFORE_CASE: [string, string, object, string[], string][] = [
  ["siem-alert-paging", "critical alert", {}, ["page"], "kase"],
  ["siem-alert-paging", "informational alert", { severity: "high" }, ["ticket"], "kase"],
  ["scanner-noise-triage", "unknown source", {}, ["alert"], "kase"],
  ["vulnerability-sla-breach", "critical, 12 days open", {}, ["escalate", "tell"], "kase"],
  ["sast-finding-to-engineering", "sql injection in orders", {}, ["issue"], "unfiled"],
];

async function replay(id: string, fixture: string, change: object, down: string[]) {
  const t = load(id);
  const fx = t.fixtures.find((f) => f.name === fixture)!;
  assert.ok(fx, `${id}: fixture ${fixture}`);
  const urls: string[] = [];
  // The calls are made in step order, so the Nth call that is not a lookup belongs to the Nth notice.
  const fetcher = async (url: string): Promise<FetchResult> => {
    if (isToken(url)) return { status: 200, headers: {}, body: Buffer.from('{"access_token":"tok","token_type":"Bearer","expires_in":3600}'), truncated: false };
    const mock = fx.mocks?.find((m) => url.includes(m.url_contains));
    const lookup = url.includes("api.greynoise.io");
    const failing = !lookup && down.length > 0;
    urls.push(url);
    return { status: failing ? 500 : mock?.status ?? 200, headers: {}, body: Buffer.from(JSON.stringify(failing ? {} : mock && "body" in mock ? mock.body : { ok: true })), truncated: false };
  };
  const app = makeApp({ key: Buffer.alloc(32, 7), fetcher: fetcher as never, packsDir: PACKS, publicUrl: "https://hooks.example.test" });
  const secrets = [...t.secrets, ...(t.packs ?? []).flatMap((p) => (JSON.parse(readFileSync(join(PACKS, `${p}.json`), "utf8")) as { secrets?: string[] }).secrets ?? [])];
  for (const n of secrets) app.secrets.set(n, n.endsWith("_URL") ? `https://${n.toLowerCase().replace(/_/g, "-")}.example.test` : `fake-${n.toLowerCase()}-0123456789`);
  const hook = app.createHook({ name: t.id, auth: "none" });
  assert.equal(app.saveWorkflow(JSON.parse(JSON.stringify(t.workflow).replace('"$HOOK"', JSON.stringify(hook.id)))).ok, true);
  const event = { ...(fx.event as { body?: object }) } as object;
  const body = Buffer.from(JSON.stringify({ ...event, ...change }));
  const runId = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body, authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const r = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(runId) as { status: string; error: string | null };
  const steps = Object.fromEntries((app.db.prepare("SELECT step_id, status FROM run_steps WHERE run_id=? ORDER BY idx").all(runId) as { step_id: string; status: string }[]).map((s) => [s.step_id, s.status]));
  const cases = (app.db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n;
  return { urls, status: r.status, error: r.error ?? "", steps, cases };
}

for (const [id, fixture, change, notices, caseStep] of BEFORE_CASE) {
  test(`${id} (${fixture}): with ${notices.join(" and ")} down, the case is still opened and the run ends failed`, async () => {
    const ok = await replay(id, fixture, change, []);
    assert.equal(ok.status, "succeeded", ok.error);
    for (const n of notices) assert.equal(ok.steps[n], "succeeded", `control: ${n} runs`);
    const r = await replay(id, fixture, change, notices);
    assert.equal(r.steps[caseStep], "succeeded", `${caseStep}: ${r.error}`);
    assert.ok(r.cases >= 1, "a case exists");
    assert.deepEqual(r.urls, ok.urls, "every call the healthy run makes is still tried");
    assert.equal(r.status, "failed");
    for (const n of notices) {
      assert.equal(r.steps[n], "failed");
      assert.match(r.error, new RegExp(`(^|\\b)${n}: `), `${n} named in: ${r.error}`);
    }
  });
}

// So that a new template cannot bring the fault back: a call that runs before an approval, or before the first case, must
// survive its own failure. The exceptions are listed with the reason stopping is right (or, for now, accepted).
const LOOKUP = "the decision rests on this lookup";
const MAY_STOP: Record<string, string> = {
  "access-request-requester-check:notify": "the approval GRANTS access: stopping is the safe side",
  "entra-risky-user-response:live": LOOKUP, "lost-device-lock:win_info": LOOKUP, "lost-device-lock:mac_info": LOOKUP,
  "m365-phish-quarantine:msg": LOOKUP, "new-admin-unticketed:change": LOOKUP, "ioc-sweep-elastic:sweep": LOOKUP,
  "phishing-url-block:add": "an approved action: the untold case reports a notice, and a failed block fails the run",
  "phishing-url-block:deploy": "an approved action that depends on the one before it",
  "phishing-url-block:tell": "last call of the approved path; the case after it is only about this notice",
};

test("gallery: no unguarded call stands between an alert and its approval or its case", () => {
  type Any = { id: string; type: string; continue_on_error?: boolean; steps?: Any[] };
  const isCall = (x: Any): boolean => x.type === "http" || x.type === "action" || (x.steps ?? []).some(isCall);
  const found: string[] = [];
  let seen = 0;
  for (const file of readdirSync(import.meta.dirname).filter((n) => n.endsWith(".json"))) {
    const steps = (load(file.slice(0, -5)).workflow?.steps ?? []) as Any[];
    if (!steps.length) continue;
    seen++;
    const gate = steps.findIndex((x) => x.type === "approval");
    // A case that only says a target was missing ("unnamed", "unnamed_<step>") is not the alert's own case.
    const kase = steps.findIndex((x) => x.type === "case" && !x.id.startsWith("unnamed"));
    for (const [i, x] of steps.entries()) if (isCall(x) && !x.continue_on_error && (i < gate || i < kase)) found.push(`${file.slice(0, -5)}:${x.id}`);
  }
  assert.ok(seen >= 80, `templates read: ${seen}`);
  assert.deepEqual(found.sort(), Object.keys(MAY_STOP).sort(), "add continue_on_error + fail_at_end, or list the step here with why stopping is right");
});
