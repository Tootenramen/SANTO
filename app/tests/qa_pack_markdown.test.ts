// TheHive shows an alert's description as its own Markdown, and Zendesk renders Markdown in a comment body written by an
// agent (an API token's user is one). Event text quoted there could show one address and open another.
// Source: web search summaries of docs.strangebee.com and Zendesk's own docs, 2026-11-29. The pages were not read, and no
// live service was tried.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ESCAPES } from "../server/packs/escape.ts";

const FIELDS: [pack: string, action: string, field: string][] = [["thehive", "create_alert", "description"], ["zendesk", "create_ticket", "body"]];
const declared = (pack: string, action: string) => (JSON.parse(readFileSync(join(import.meta.dirname, "..", "packs", `${pack}.json`), "utf8")) as { actions: Record<string, { escape?: Record<string, string> }> }).actions[action]!.escape;

test("the shared escaper splits a Markdown link from its address", () => {
  assert.ok(!ESCAPES.any("[https://good.example](https://evil.example)").includes("]("));
});

for (const [pack, action, field] of FIELDS) {
  test(`${pack} ${action} escapes its ${field}`, { todo: `packs: packs/${pack}.json declares no escape for ${field}` }, () => {
    assert.equal(declared(pack, action)?.[field], "any");
  });
}
