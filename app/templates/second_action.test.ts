// OPEN GAP (BACKLOG, packs -> core). A person approves two independent response actions at once; the first one fails; the
// second is never sent. Today a template cannot say "carry on, and still end the run as failed": `continue_on_error` ends
// it succeeded, and a failed `parallel` step records no branch outcomes, so nobody can read which action did happen.
// The second test of each pair is `todo` until the engine can express it. The first (the first action really was tried and
// failed, and the run says so) must hold now, so a typo in a row cannot hide behind the todo.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";
import type { FetchResult } from "../server/security/ssrf.ts";

const PACKS = join(import.meta.dirname, "..", "packs");
type Fixture = { name: string; event: unknown; decisions?: string[]; expire?: boolean; mocks?: { url_contains: string; status?: number; body?: unknown }[] };
type Template = { id: string; secrets: string[]; packs?: string[]; workflow: object; fixtures: Fixture[] };

// [template, part of the first action's URL, part of the second action's URL]. The first approved fixture is replayed.
const PAIRS: [string, string, string][] = [
  ["ransomware-containment", "/devices-actions/", "/lifecycle/suspend"],
  ["brute-force-login", "/firewall/access_rules/", "/lifecycle/reset_password"],
  ["compromised-identity", "/lifecycle/suspend", "/sessions/revoke"],
  ["mfa-fatigue", "/lifecycle/reset_factors", "/sessions/revoke"],
  ["mailbox-forwarding-rule", "revokeSignInSessions", "/inbox-rules/"],
  ["employee-offboarding", "/lifecycle/suspend", "/sessions/revoke"],
  ["offboarding-manager-handover", "/lifecycle/suspend", "/sessions/revoke"],
];

async function firstFails(id: string, first: string) {
  const t = JSON.parse(readFileSync(join(import.meta.dirname, `${id}.json`), "utf8")) as Template;
  const fx = t.fixtures.find((f) => !("answer" in f) && f.decisions?.length && f.decisions.every((d) => d === "approved"))!;
  const sent: string[] = [];
  let clock = 1_800_000_000_000;
  const fetcher = async (url: string, o: { method?: string } = {}): Promise<FetchResult> => {
    if (/\/oauth2\/(v2\.0\/)?token$/.test(new URL(url).pathname)) return { status: 200, headers: {}, body: Buffer.from('{"access_token":"tok","token_type":"Bearer","expires_in":3600}'), truncated: false };
    sent.push(`${o.method ?? "GET"} ${url}`);
    const mock = fx.mocks?.find((m) => url.includes(m.url_contains));
    const failing = url.includes(first) && (o.method ?? "GET") !== "GET";
    return { status: failing ? 500 : mock?.status ?? 200, headers: {}, body: Buffer.from(JSON.stringify(failing ? {} : mock?.body ?? { ok: true })), truncated: false };
  };
  const app = makeApp({ key: Buffer.alloc(32, 7), fetcher: fetcher as never, packsDir: PACKS, publicUrl: "https://hooks.example.test", now: () => clock });
  const secrets = [...t.secrets, ...(t.packs ?? []).flatMap((p) => (JSON.parse(readFileSync(join(PACKS, `${p}.json`), "utf8")) as { secrets?: string[] }).secrets ?? [])];
  for (const n of secrets) app.secrets.set(n, n.endsWith("_URL") ? `https://${n.toLowerCase().replace(/_/g, "-")}.example.test` : `fake-${n.toLowerCase()}-0123456789`);
  const hook = app.createHook({ name: t.id, auth: "none" });
  assert.equal(app.saveWorkflow(JSON.parse(JSON.stringify(t.workflow).replace('"$HOOK"', JSON.stringify(hook.id)))).ok, true);
  const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(fx.event)), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  if (fx.expire) { clock += 7 * 86_400_000; app.tick(); await app.engine.idle(); }
  for (;;) {
    const a = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(run) as { id: string } | undefined;
    if (!a) break;
    app.engine.decide(a.id, "approved", "an");
    await app.engine.idle();
  }
  const status = (app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status;
  return { sent, status };
}

for (const [id, first, second] of PAIRS) {
  test(`${id}: when the first approved action fails, the run says it failed`, async () => {
    const r = await firstFails(id, first);
    assert.ok(r.sent.some((x) => x.includes(first)), `the first action was tried: ${r.sent.join(" | ")}`);
    assert.equal(r.status, "failed");
  });
  test(`${id}: when the first approved action fails, the second is still sent`, { todo: "OPEN GAP: needs an engine option to carry on and still end failed (BACKLOG, packs -> core)" }, async () => {
    const r = await firstFails(id, first);
    assert.ok(r.sent.some((x) => x.includes(second)), `second action not sent: ${r.sent.join(" | ")}`);
  });
}
