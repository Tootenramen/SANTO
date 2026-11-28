// The approver sees what an HTTP body says: secrets masked (in every encoding the step record masks), long bodies cut after
// masking, and no secret fragment surviving a cut that lands inside one.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";
import { PREVIEW_BODY_MAX } from "./engine.ts";

const SECRET = "tok+/=fake secret 0123456789";

type Item = { step: string; body_preview?: string; body_sha256?: string };
async function preview(steps: unknown[]): Promise<{ items: Item[]; raw: string }> {
  const app = makeApp();
  app.secrets.set("API_TOKEN", SECRET);
  const hook = app.createHook({ name: "h", auth: "none" });
  const saved = app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "ok", type: "approval", message: "send?" }, ...steps] });
  assert.deepEqual(saved.errors, []);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ host: "web-01" })), authReason: "t", source: "t" });
  await app.engine.idle();
  const raw = (app.db.prepare("SELECT preview_json AS p FROM approvals").get() as { p: string }).p;
  return { items: (JSON.parse(raw) as { items: Item[] }).items, raw };
}
const http = (id: string, body: unknown) => ({ id, type: "http", method: "POST", url: "https://api.example.com/x", body });

test("the preview shows the body with secrets masked, plain and percent-encoded", async () => {
  const { items, raw } = await preview([
    http("json", { isolate: "{{ event.body.host }}", token: "{{ secrets.API_TOKEN }}" }),
    http("form", "t={{ urlencode(secrets.API_TOKEN) }}&h={{ event.body.host }}"),
    { id: "nobody", type: "http", method: "GET", url: "https://api.example.com/y" },
  ]);
  assert.equal(items[0]!.body_preview, '{"isolate":"web-01","token":"***"}');
  assert.equal(items[1]!.body_preview, "t=***&h=web-01");
  assert.equal(items[2]!.body_preview, undefined);
  assert.ok(items[0]!.body_sha256);
  assert.ok(!raw.includes("fake secret") && !raw.includes("fake%20secret"), "no encoding of the secret is stored");
});

test("a long body is cut after masking: a secret straddling the limit leaves no fragment", async () => {
  const pad = "a".repeat(PREVIEW_BODY_MAX - 6);
  const { items, raw } = await preview([http("long", `${pad}{{ secrets.API_TOKEN }}${"b".repeat(100)}`)]);
  assert.equal(items[0]!.body_preview, `${pad}***bbb... [cut: ${PREVIEW_BODY_MAX - 6 + 3 + 100} characters in total]`);
  assert.ok(!raw.includes("tok+/"));
});
