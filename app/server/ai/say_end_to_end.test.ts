// Say it, and it happens, once, and only after a person says yes: plain words -> a drafted workflow -> an event -> a case and
// an approval -> yes -> exactly one call to the connector's local stand-in. Real engine and packs; the vendors are stand-ins on
// this PC, so this proves what SANTO sends, not what a real service does.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";
import { sentineloneFake } from "../../packs/fakes/sentinelone.ts";
import { zscalerFake } from "../../packs/fakes/zscaler.ts";
import { activeDirectoryFake } from "../../packs/fakes/active_directory.ts";

type Fake = { handler: (req: never, res: never) => void; calls: { method: string; path: string; status: number }[] };
const CASES = [
  {
    pack: "sentinelone", say: "When SentinelOne sees a threat, open a case, ask me, then disconnect the machine.", action: "sentinelone.disconnect_agent",
    event: { title: "Ransomware behavior", agentRealtimeInfo: { agentId: "agent-1" } }, call: /agents\/actions\/disconnect/,
    make: () => { const f = sentineloneFake({ token: "t", agents: ["agent-1"] }); return { fake: f as unknown as Fake, secrets: { S1_API_TOKEN: "t" }, config: (u: string) => ({ base_url: u }) }; },
  },
  {
    pack: "zscaler", say: "Open a case, ask me, then block the URL in Zscaler.", action: "zscaler.block_urls",
    event: { title: "Phishing page", url: "bad.example.test" }, call: /blacklistUrls\?action=ADD_TO_LIST/,
    make: () => { const f = zscalerFake({ clientId: "i", clientSecret: "s" }); return { fake: f as unknown as Fake, secrets: { ZSCALER_CLIENT_ID: "i", ZSCALER_CLIENT_SECRET: "s" }, config: (u: string) => ({ base_url: u, login_base: u }) }; },
  },
  {
    pack: "active_directory", say: "Open a case, ask me, then disable the account in Active Directory.", action: "active_directory.disable_account",
    event: { title: "Kerberoasting", identity_id: "ident1", account_id: "acct1" }, call: /invokeAction/,
    make: () => { const f = activeDirectoryFake({ clientId: "i", clientSecret: "s", accounts: [{ id: "ident1", sid: "S-1-5-21-1", adId: "acct1", isEnabled: true }] }); return { fake: f as unknown as Fake, secrets: { AD_GRAPH_CLIENT_ID: "i", AD_GRAPH_CLIENT_SECRET: "s" }, config: (u: string) => ({ base_url: u, login_base: u, tenant_id: "t1" }) }; },
  },
];

for (const c of CASES) {
  test(`${c.pack}: drafted from plain words, nothing is sent before the yes, then exactly one call`, async () => {
    const { fake, secrets, config } = c.make();
    const svc = await listen(fake.handler as never);
    const app = makeApp({ dbPath: ":memory:" });
    const count = (sql: string) => (app.db.prepare(sql).get() as { n: number }).n;
    const sent = () => fake.calls.filter((x) => c.call.test(x.path) && x.status < 300);
    const fire = () => app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(c.event)), authReason: "t", source: "t" });
    const hook = app.createHook({ name: "h", auth: "none" });
    try {
      for (const [k, v] of Object.entries(secrets)) app.secrets.set(k, v);
      const conf = app.configurePack(c.pack, { config: config(svc.url), egress_hosts: [`127.0.0.1:${svc.port}`] });
      assert.deepEqual(conf.errors, []);
      fire(); // the source has now sent one event, so its fields are known
      await app.engine.idle();
      const d = await app.draftWorkflowFromText(c.say, hook.id, "dana");
      assert.ok(d.ok, JSON.stringify(d));
      const steps = d.workflow!.steps.map((s) => s.type);
      assert.deepEqual(steps.slice(-2), ["approval", "action"], d.notes?.join(" | "));
      assert.equal((d.workflow!.steps.at(-1) as unknown as { action: string }).action, c.action);
      const on = app.setWorkflowEnabled(d.workflow!.id, true, "dana");
      assert.ok(on.ok, JSON.stringify(on));
      const before = sent().length;
      fire();
      await app.engine.idle();
      assert.equal(count("SELECT COUNT(*) AS n FROM approvals WHERE status='pending'"), 1, "one approval is waiting");
      assert.equal(sent().length, before, "nothing is sent before the yes");
      app.engine.decide((app.db.prepare("SELECT id FROM approvals WHERE status='pending'").get() as { id: string }).id, "approved", "dana");
      await app.engine.idle();
      assert.equal(sent().length, before + 1, `exactly one call after the yes: ${JSON.stringify(fake.calls)}`);
      assert.equal(app.audit.verify().ok, true);
    } finally { app.db.close(); await svc.close(); }
  });
}
