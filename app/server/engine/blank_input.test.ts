// packs' report: a pack input that asks for at least one character took a value of only spaces, and it was sent.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "../../tests/helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "mdm.json"), JSON.stringify({ id: "mdm", name: "mdm", version: "1", egress_hosts: ["mdm.example.com"], actions: {
  tag: { input_schema: { type: "object", required: ["id"], properties: { id: { type: "string", minLength: 1 }, note: { type: "string" }, tags: { type: "array", items: { type: "string", minLength: 1 } } } },
    http: { method: "POST", url: "https://mdm.example.com/tag", body: { id: "{{ input.id }}", note: "{{ input.note }}" } } },
} }));

async function send(body: object) {
  const sent: string[] = [];
  const app = makeApp({ packsDir: dir, fetcher: (async (url: string) => { sent.push(String(url)); return { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{}"), truncated: false }; }) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  const wf = { id: "w", name: "w", trigger: { hook }, steps: [{ id: "tag", type: "action", action: "mdm.tag", input: { id: "{{ event.body.id }}", note: "{{ event.body.note }}", tags: "{{ event.body.tags }}" } }] };
  assert.deepEqual(app.saveWorkflow(wf).errors, []);
  const rid = app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }).runs[0]!;
  await app.engine.idle();
  const run = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(rid) as { status: string; error: string | null };
  return { ...run, sent: sent.length };
}

test("an input that asks for at least one character refuses blank text, in a field and in a list, and nothing is sent", async () => {
  for (const [body, where] of [
    [{ id: "   ", note: "n", tags: ["a"] }, /input\.id: blank/],
    [{ id: String.fromCharCode(0x200b), note: "n", tags: ["a"] }, /input\.id: blank/],
    [{ id: "7", note: "n", tags: ["a", " \t"] }, /input\.tags\[1\]: blank/],
  ] as const) {
    const r = await send(body);
    assert.equal(r.status, "failed", JSON.stringify(body));
    assert.match(r.error!, where);
    assert.equal(r.sent, 0, JSON.stringify(body));
  }
});

test("a field that asks for no length may be blank, and text with something in it goes out as it is", async () => {
  const r = await send({ id: " 7 ", note: "   ", tags: ["a"] });
  assert.deepEqual([r.status, r.error, r.sent], ["succeeded", null, 1]);
});
