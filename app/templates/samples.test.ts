// APP-7: the first-run sample alerts. They must be plainly SIMULATED, contain nothing that could be someone's real data,
// and give a useful watch briefing with no workflow built: every attack is listed for a person, and routine alerts are
// never raised.
import "./own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { watchBriefing } from "../server/briefing.ts";
import { makeApp } from "../tests/helpers.ts";

type Sample = { key: string; tool: string; kind: "attack" | "routine"; story: string; event: Record<string, unknown> & { title: string; source: string } };
const { samples } = JSON.parse(readFileSync(new URL("./samples/first-run.json", import.meta.url), "utf8")) as { samples: Sample[] };

test("samples: every source has an attack and a routine alert, each marked SIMULATED", () => {
  assert.equal(new Set(samples.map((s) => s.key)).size, samples.length, "keys are unique");
  assert.equal(new Set(samples.map((s) => s.event.title)).size, samples.length, "titles are unique, so briefing rows cannot merge");
  for (const tool of ["Endpoint (EDR)", "Identity", "Mail", "Firewall"]) {
    assert.deepEqual(samples.filter((s) => s.tool === tool).map((s) => s.kind).sort(), ["attack", "routine"], tool);
  }
  for (const s of samples) {
    assert.equal(s.event.simulated, true, s.key);
    assert.match(s.event.source, /^sample-/, s.key);
    assert.ok(s.story.length > 10, s.key);
  }
});

test("samples: only documentation or private addresses, and only reserved domains", () => {
  const text = JSON.stringify(samples.map((s) => s.event));
  const addresses = text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
  assert.ok(addresses.length >= 4, "the check found the addresses");
  for (const a of addresses) assert.match(a, /^(192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|10\.)/, a);
  const hosts = [...text.matchAll(/(?:@|https?:\/\/)([a-z0-9.-]+)/gi)].map((m) => m[1]!);
  assert.ok(hosts.length >= 4, "the check found the domains");
  for (const h of hosts) assert.match(h, /(^|\.)example\.(com|net|org)$/, h);
});

test("samples: with no workflow, the briefing lists every attack as SIMULATED and never raises a routine one", (t) => {
  const app = makeApp();
  const hook = app.createHook({ name: "first-run samples", auth: "none" });
  const ids = new Map(samples.map((s) => [s.key, app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(s.event)), authReason: "test", source: "test" }).event_id]));
  const b = watchBriefing(app.db, (id) => app.ingress.scopeOf(id), { now: Date.now() + 1000 });
  assert.deepEqual([b.received, b.read, b.not_read, b.without_a_workflow], [samples.length, samples.length, 0, samples.length]);
  const listed = new Map(b.needs_you.map((i) => [i.event_id, i]));
  const readings = samples.map((s) => { const r = listed.get(ids.get(s.key)!); return `${s.key}=${r ? `${r.verdict}/${r.severity}` : "routine"}`; }).join(" ");
  t.diagnostic(`first-run readings: ${readings}`);
  for (const s of samples.filter((x) => x.kind === "attack")) {
    const row = listed.get(ids.get(s.key)!);
    assert.ok(row, `${s.key} must need a person (${readings})`);
    assert.equal(row.simulated, true, s.key);
    assert.ok(b.markdown.includes(`(SIMULATED) ${s.event.title}`), `${s.key} is labelled in the written briefing`);
  }
  // The briefing keeps what the rules cannot call, so a routine alert may be listed as "unknown". It must never be raised
  // as suspicious or malicious, and it sits under every attack. At least one per run of samples is left off entirely, or
  // the first run would not show that routine noise is filtered.
  const order = b.needs_you.map((i) => i.event_id);
  const lastAttack = Math.max(...samples.filter((x) => x.kind === "attack").map((s) => order.indexOf(ids.get(s.key)!)));
  const routine = samples.filter((x) => x.kind === "routine");
  for (const s of routine) {
    const row = listed.get(ids.get(s.key)!);
    if (!row) continue;
    assert.equal(row.verdict, "unknown", `${s.key} must not be raised (${readings})`);
    assert.ok(order.indexOf(row.event_id) > lastAttack, `${s.key} sits under the attacks (${order.join(" ")})`);
  }
  assert.ok(routine.filter((s) => !listed.has(ids.get(s.key)!)).length >= 3, `most routine samples are left off (${readings})`);
});
