// What a draft says about how often it would have started. The counts come from the real engine and admin API; the words
// and the comparison that decides "is this answer new" are the console's own.
//   node --disable-warning=ExperimentalWarning --test web/draft_recent.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, startAdmin } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "31_drafts.js"), "utf8").replace(/\r\n/g, "\n");
const a = src.indexOf("// What a draft's start condition matched"), b = src.indexOf("function draftBlock", a);
const words = (d: unknown) => (vm.runInNewContext(`${src.slice(a, b)};recentWords`, {}) as (d: unknown) => string)(d);

test("the words for a count", () => {
  assert.ok(a >= 0 && b > a, "recentWords");
  const d = (checked: number, matched: number, steps: unknown[] = [], trigger: Record<string, unknown> = { when: "event.x" }) => ({ recent: { checked, matched }, steps, trigger });
  assert.equal(words({ steps: [] }), "", "a reply without counts says nothing");
  assert.equal(words(d(0, 0)), "No recent stored event could be checked against its start condition.");
  assert.equal(words(d(50, 0)), "Its start condition matches none of 50 recent events checked on this hook. That is not a fault by itself: a playbook for something rare should seldom start.");
  assert.equal(words(d(1, 1)), "Its start condition matches 1 of the 1 recent event checked on this hook. Rate limits, dropped repeats and steps that get skipped are not counted.");
  const gate = [{ type: "parallel", branches: [[{ type: "approval" }]] }];
  assert.equal(words(d(50, 31, gate)), "Its start condition matches 31 of 50 recent events checked on this hook. Every run that reaches an approval waits for a person. Rate limits, dropped repeats and steps that get skipped are not counted.");
  assert.doesNotMatch(words(d(50, 1, gate)), /waits for a person/);
  assert.doesNotMatch(words(d(50, 2, [{ type: "log", message: '"type":"approval"' }])), /waits for a person/, "text inside a step is not an approval");
  assert.match(words(d(2, 2, [], {})), /^It has no start condition, so it matches 2 of 2 recent events/);
});

test("the card asks for the counts, and they are not what makes an answer new", async () => {
  assert.equal((src.match(/\/drafts`\)/g) ?? []).length, 0, "every look goes through ask()");
  assert.ok(src.includes("const ask = () => api(\"GET\", `/api/hooks/${hook.id}/drafts?recent=1`);"));
  const line = src.split("\n").find((l) => l.trim().startsWith("const saying ="))!;
  const saying = vm.runInNewContext(`${line.trim()}\nsaying`, {}) as (r: unknown) => string;
  const app = makeApp();
  const admin = await startAdmin(app, "tok");
  try {
    const hook = app.createHook({ name: "edr", auth: "none" }).id;
    const send = async (body: unknown) => { app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }); await app.engine.idle(); };
    type Reply = { drafts: { template_id: string; recent: { checked: number; matched: number }; steps: unknown[]; trigger: unknown }[] };
    const get = async () => (await (await fetch(`${admin.url}/api/hooks/${hook}/drafts?recent=1&pack=crowdstrike&limit=20`, { headers: { authorization: "Bearer tok" } })).json()) as Reply;
    const fixture = app.templates.get("endpoint-isolation")!.fixtures[0]!.event;
    await send(fixture);
    const first = await get();
    await send(fixture);
    const second = await get();
    const of = (r: Reply) => r.drafts.find((d) => d.template_id === "endpoint-isolation")!;
    assert.deepEqual([of(first).recent, of(second).recent], [{ checked: 1, matched: 1 }, { checked: 2, matched: 2 }]);
    assert.equal(saying(second), saying(first), "a new matching event alone offers no update");
    assert.match(words(of(second)), /^Its start condition matches 2 of 2 recent events/);
  } finally { await admin.close(); }
});
