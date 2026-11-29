// A value in the path of an `http` step is not percent-encoded. f5ca5ad refuses one that leaves a segment empty, "." or "..".
// One holding "?" or "#" still moves the request: everything the author wrote after it leaves the path, so a DELETE of
// {base}/rules/{id}/sessions becomes a DELETE of the rule. Found by security 2026-11-29. Either safe answer closes it:
// refuse and send nothing, or send with the rest of the author's path intact. Never remove a case to get green.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp } from "../../tests/helpers.ts";

async function send(id: string): Promise<string[]> {
  const sent: string[] = [];
  const app = makeApp({ dbPath: ":memory:", fetcher: (async (url: string) => { sent.push(new URL(url).pathname); return { status: 200, headers: {}, body: Buffer.from("{}"), truncated: false }; }) as never });
  const hook = app.createHook({ name: "h", auth: "none" });
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, egress: { allow: ["api.example.test"] }, steps: [{ id: "go", type: "http", method: "DELETE", url: "https://api.example.test/v1/rules/{{ event.body.id }}/sessions" }] } as never).errors, []);
  app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ id })), authReason: "test", source: "test" });
  await app.engine.idle();
  app.db.close();
  return sent;
}

test("url cut: control, a plain id is sent to the path the author wrote and \"..\" is refused", async () => {
  assert.deepEqual(await send("42"), ["/v1/rules/42/sessions"]);
  assert.deepEqual(await send(".."), []);
});

for (const id of ["42#", "42?x="])
  test(`url cut: an id of ${JSON.stringify(id)} does not drop the rest of the path`, { todo: "core: a value in the path must not bring \"?\" or \"#\"" }, async () => {
    const sent = await send(id);
    assert.ok(sent.every((p) => p.endsWith("/sessions")), sent.join());
  });
