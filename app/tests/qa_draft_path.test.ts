// QA, Director 80/20 priorities 2 and 3 together: "an e2e run of that whole path from an empty install with the fake
// CrowdStrike". core's server/drafted.test.ts walks the path against a stand-in that accepts any request. This one runs it
// against packs/fakes/crowdstrike.ts, which wants a real token exchange (201) and answers with the documented statuses and
// reply keys, including the ways it says no. Built from public docs. Not tested against CrowdStrike.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen, startAdmin, startIngress, signedHeaders, post } from "./helpers.ts";
import { crowdstrikeFake, type FakeOptions } from "../packs/fakes/crowdstrike.ts";

const BOOT = "bootstrap-token-for-this-test";
const PASSWORD = "correct horse battery staple";
const EVENT = { hostname: "LT-0042", device_id: "dev-7f3a", detection: "Trojan dropper", description: "ransomware encrypted files; vssadmin delete shadows /all /quiet", user: "jo@example.com" };
const DEVICE = "/devices/entities/devices-actions/v2?action_name=";

/** Empty install -> connect CrowdStrike -> see the draft -> a signed-in person approves it once -> one real event arrives
 *  and its containment is approved. `change` alters how the fake answers, from just before the event. */
async function walk(change: Partial<FakeOptions> = {}) {
  const options: FakeOptions = { clientId: "fake-client-id", clientSecret: "fake-secret-value-0123456789" };
  const fake = crowdstrikeFake(options);
  const falcon = await listen(fake.handler);
  const tickets: string[] = [];
  const desk = await listen((req, res) => { req.resume(); req.on("end", () => { tickets.push(`${req.method} ${req.url}`); res.setHeader("content-type", "application/json"); res.end("{}"); }); });
  const app = makeApp();
  const admin = await startAdmin(app, BOOT);
  const ingress = await startIngress(app);
  const close = async () => { await admin.close(); await ingress.close(); await falcon.close(); await desk.close(); };
  try {
    const as = (token: string) => async (method: string, path: string, body?: unknown) => {
      const r = await fetch(admin.url + path, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: await r.json() as Record<string, any> };
    };
    const count = (table: string) => (app.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    assert.deepEqual([count("workflows"), count("hooks"), count("users")], [0, 0, 0], "an empty install");
    const hook = (await as(BOOT)("POST", "/api/hooks", { name: "CrowdStrike detections" })).json as { id: string; secret: string };
    assert.equal((await as(BOOT)("POST", "/api/users", { name: "dana", role: "admin", password: PASSWORD })).status, 201);
    const dana = as(String((await post(`${admin.url}/api/login`, { name: "dana", password: PASSWORD })).json.token));
    app.secrets.set("FALCON_CLIENT_ID", options.clientId);
    app.secrets.set("FALCON_CLIENT_SECRET", options.clientSecret);
    app.secrets.set("TICKETS_URL", desk.url);
    assert.deepEqual(app.configurePack("crowdstrike", { config: { base_url: falcon.url }, egress_hosts: [`127.0.0.1:${falcon.port}`] }).errors, []);

    const listed = await dana("GET", `/api/hooks/${hook.id}/drafts?limit=20`);
    const draft = (listed.json.drafts as { template_id: string; hash: string }[]).find((d) => d.template_id === "endpoint-isolation")!;
    assert.ok(draft, JSON.stringify(listed.json));
    const tried = await dana("POST", `/api/hooks/${hook.id}/drafts/endpoint-isolation/try`, {});
    assert.deepEqual([tried.status, tried.json.outcome], [200, "succeeded"], JSON.stringify(tried.json));
    assert.deepEqual([fake.calls.length, tickets.length, count("workflows"), count("runs"), count("cases")], [0, 0, 0, 0, 0], "nothing is sent or stored before approval");

    const yes = await dana("POST", `/api/hooks/${hook.id}/drafts/approve`, { drafts: [{ template_id: draft.template_id, hash: draft.hash }] });
    assert.equal(yes.status, 200, JSON.stringify(yes.json));
    assert.equal(fake.calls.length, 0, "turning it on sends nothing");

    Object.assign(options, change);
    assert.equal((await post(`${ingress.url}/hook/${hook.id}`, EVENT, signedHeaders(hook.secret, EVENT))).status, 202);
    await app.engine.idle();
    assert.equal(fake.calls.length, 0, "containment waits for its own approval");
    const pending = app.db.prepare("SELECT id, run_id FROM approvals WHERE status='pending'").all() as { id: string; run_id: string }[];
    assert.equal(pending.length, 1);
    app.engine.decide(pending[0]!.id, "approved", "dana");
    await app.engine.idle();

    const run = pending[0]!.run_id;
    const state = () => ({
      run: (app.db.prepare("SELECT status FROM runs WHERE id=?").get(run) as { status: string }).status,
      calls: fake.calls.map((c) => `${c.path} ${c.status}`),
      cases: app.db.prepare("SELECT title FROM cases ORDER BY rowid").all().map((r) => (r as { title: string }).title),
      tickets: tickets.length,
    });
    return { app, run, state, close };
  } catch (e) { await close(); throw e; }
}

test("qa draft path: empty install to containment against the CrowdStrike fake, then a rollback releases the host", async () => {
  const w = await walk();
  try {
    assert.deepEqual(w.state(), { run: "succeeded", calls: ["/oauth2/token 201", `${DEVICE}contain 202`], cases: ["EDR detection on LT-0042: Trojan dropper"], tickets: 1 });
    const back = await w.app.engine.rollbackRun(w.run, "dana", "false alarm");
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.equal(w.state().calls.at(-1), `${DEVICE}lift_containment 202`);
    assert.equal(w.app.audit.verify().ok, true);
  } finally { await w.close(); }
});

test("qa draft path: a 202 that refuses the host opens a 'NOT confirmed' case", async () => {
  const w = await walk({ refuse: ["dev-7f3a"] });
  try {
    const s = w.state();
    assert.deepEqual(s.calls, ["/oauth2/token 201", `${DEVICE}contain 202`]);
    assert.equal(s.cases.length, 2, JSON.stringify(s.cases));
    assert.match(s.cases[1]!, /^LT-0042: containment NOT confirmed\. CrowdStrike's reply listed 1 error\(s\) and 0 accepted device\(s\)\./);
  } finally { await w.close(); }
});

for (const [what, change, status] of [["a client without Hosts write", { hostsWrite: false }, 403], ["a rate limit", { failWith: 429 }, 429], ["a server error", { failWith: 500 }, 500]] as const)
  test(`qa draft path: ${what} fails the run where a person sees it, and nothing claims the host was contained`, async () => {
    const w = await walk(change);
    try {
      const s = w.state();
      assert.deepEqual([s.run, s.calls.at(-1), s.tickets], ["failed", `${DEVICE}contain ${status}`, 0], JSON.stringify(s));
      assert.equal(s.calls.filter((c) => c.startsWith(DEVICE)).length, 1, "an action is not retried on its own");
      const done = w.app.db.prepare("SELECT COUNT(*) AS n FROM run_steps WHERE run_id=? AND step_id='contain' AND status='succeeded'").get(w.run) as { n: number };
      assert.equal(done.n, 0);
      const back = await w.app.engine.rollbackRun(w.run, "dana", "check");
      assert.deepEqual([back.ok, back.error], [false, "nothing to roll back"]);
      // Someone who only watches cases must learn it too: the case this run opened says the run did not finish.
      const notes = w.app.db.prepare("SELECT t.data_json FROM case_timeline t JOIN cases c ON c.id=t.case_id WHERE c.title='EDR detection on LT-0042: Trojan dropper' AND t.kind='run_failed'").all()
        .map((r) => JSON.parse((r as { data_json: string }).data_json) as { run: string; error: string; note: string });
      assert.deepEqual(notes.map((n) => [n.run, n.error.startsWith("contain: "), /did not finish/.test(n.note)]), [[w.run, true, true]], JSON.stringify(notes));
    } finally { await w.close(); }
  });
