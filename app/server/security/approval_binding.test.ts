// IDEAS-security #1, approval binding ("what you approve is what is sent"). Spec for core, as a regression that is todo until
// it lands: when a run parks on an approval, the engine records a PREVIEW of the outbound requests that approval covers (method,
// url, body digest, secret NAMES) on the approval row, and the console shows it. On resume, before each covered request goes
// out, the engine recomputes it; if it differs from the preview (data read after the approval changed in between), the request
// is NOT sent and a fresh approval is requested with the new preview. Today there is no preview, so the approver of "isolate
// web-01" (agent A-1) silently authorizes whatever the asset table says at execution time (here agent A-2, another machine).
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../../tests/helpers.ts";

const SPEC = "core: approval binding (docs/security/IDEAS-security.md #1) - record a preview on the approval, re-request on mismatch";

// Built by core 0b9ba97 (preview on the approval, rebind on mismatch); this was a todo until then.
void SPEC;
test("approval binding: a request that changed after the approval is not sent; a fresh approval shows the new one", async () => {
  const app = makeApp();
  const sent: string[] = [];
  const edr = await listen((req, res) => { sent.push(`${req.method} ${req.url}`); res.end("{}"); });
  try {
    app.tables.create("assets", "host -> EDR agent (CMDB sync)", "alice");
    app.tables.upsert("assets", "web-01", { agent: "A-1" }, { tainted: false, by: "alice" });
    const hook = app.createHook({ name: "alerts", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "iso", name: "isolate", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "Isolate {{ event.body.host }}?" },
      { id: "lk", type: "lookup", table: "assets", key: "{{ event.body.host }}" },
      { id: "isolate", type: "http", method: "POST", url: `${edr.url}/isolate/{{ urlencode(steps.lk.output.value.agent) }}` },
    ] }).errors, []);
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"host":"web-01"}'), authReason: "t", source: "t" });
    await app.engine.idle();
    const pending = () => app.db.prepare("SELECT * FROM approvals WHERE status='pending'").all() as Record<string, unknown>[];
    const first = pending();
    assert.equal(first.length, 1);
    assert.match(JSON.stringify(first[0]), /\/isolate\/A-1/, "the approval records the request it covers, as the approver sees it");
    app.tables.upsert("assets", "web-01", { agent: "A-2" }, { tainted: false, by: "cmdb" }); // changes while the approval waits
    assert.equal(app.engine.decide(first[0]!.id as string, "approved", "bob").ok, true);
    await app.engine.idle();
    assert.deepEqual(sent, [], "bob approved A-1; nothing may go to A-2 on that approval");
    const second = pending();
    assert.equal(second.length, 1, "a fresh approval is requested");
    assert.match(JSON.stringify(second[0]), /\/isolate\/A-2/);
    assert.equal(app.engine.decide(second[0]!.id as string, "approved", "bob").ok, true);
    await app.engine.idle();
    assert.deepEqual(sent, ["POST /isolate/A-2"]);
  } finally { await edr.close(); }
});

test("approval binding: control - unchanged data goes out on the first approval, exactly once", async () => {
  const app = makeApp();
  const sent: string[] = [];
  const edr = await listen((req, res) => { sent.push(`${req.method} ${req.url}`); res.end("{}"); });
  try {
    app.tables.create("assets", "host -> EDR agent", "alice");
    app.tables.upsert("assets", "web-01", { agent: "A-1" }, { tainted: false, by: "alice" });
    const hook = app.createHook({ name: "alerts", auth: "none" });
    app.saveWorkflow({ id: "iso", name: "isolate", trigger: { hook: hook.id }, steps: [
      { id: "ask", type: "approval", message: "Isolate {{ event.body.host }}?" },
      { id: "lk", type: "lookup", table: "assets", key: "{{ event.body.host }}" },
      { id: "isolate", type: "http", method: "POST", url: `${edr.url}/isolate/{{ urlencode(steps.lk.output.value.agent) }}` },
    ] });
    app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"host":"web-01"}'), authReason: "t", source: "t" });
    await app.engine.idle();
    const [a] = app.db.prepare("SELECT id FROM approvals WHERE status='pending'").all() as { id: string }[];
    assert.equal(app.engine.decide(a!.id, "approved", "bob").ok, true);
    await app.engine.idle();
    assert.deepEqual(sent, ["POST /isolate/A-1"]);
    assert.equal((app.db.prepare("SELECT COUNT(*) n FROM approvals").get() as { n: number }).n, 1);
  } finally { await edr.close(); }
});
