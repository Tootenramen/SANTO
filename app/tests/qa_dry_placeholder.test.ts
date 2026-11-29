// A dry run writes NOT-KNOWN-IN-A-DRY-RUN where a pack input would have come from a reply. A live run must never send that
// text. The field here has no length or format rule, so nothing but the dry-run check keeps the placeholder out.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "./helpers.ts";

test("a live run whose lookup came back empty sends no dry-run placeholder", async () => {
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "mdm.json"), JSON.stringify({ id: "mdm", name: "mdm", version: "1", egress_hosts: ["mdm.example.com"], actions: {
    find: { input_schema: { type: "object", properties: { id: { type: "string" } } }, http: { url: "https://mdm.example.com/d/{{ input.id }}" }, output: { key: "{{ response.body.key }}" } },
    lock: { input_schema: { type: "object", properties: { key: { type: "string" } } }, http: { method: "POST", url: "https://mdm.example.com/lock", body: { key: "{{ input.key }}" } } },
  } }));
  const sent: string[] = [];
  const app = makeApp({ packsDir: dir, fetcher: (async (url: string, o: { body?: unknown }) => { sent.push(`${String(url)} ${String(o.body ?? "")}`); return { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{}"), truncated: false }; }) as never });
  const hook = app.createHook({ name: "h", auth: "none" }).id;
  assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook }, steps: [
    { id: "info", type: "action", action: "mdm.find", input: { id: "7" } },
    { id: "lock", type: "action", action: "mdm.lock", input: { key: "{{ steps.info.output.key }}" } },
  ] }).errors, []);
  app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from("{}"), authReason: "t", source: "t" });
  await app.engine.idle();
  assert.ok(sent.length >= 1, "the lookup went out");
  assert.deepEqual(sent.filter((s) => s.includes("NOT-KNOWN")), []);
});
