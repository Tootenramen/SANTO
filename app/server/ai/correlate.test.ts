// PAR-4 correlation proof: prior sightings come from the local raw-event store, only real indicators are accepted, other
// events' bodies never leave, and the offline agent cites the sighting as evidence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db.ts";
import { relatedEvents, indicatorKind, RELATED_EVENTS, isBuiltinTool } from "./correlate.ts";
import { toolsFromPacks } from "./agent_step.ts";
import { runAgent } from "./agent.ts";
import { OfflineProvider } from "./provider.ts";
import { correlationClaim } from "./offline_agent.ts";

const DAY = 86_400_000, NOW = 1_800_000_000_000;

function store() {
  const dir = mkdtempSync(join(tmpdir(), "hf-corr-"));
  const db = openDb(join(dir, "t.db"));
  const put = (id: string, hook: string, at: number, body: unknown) =>
    db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)").run(id, hook, at, "POST", Buffer.from(JSON.stringify(body)), "x");
  return { db, put, done: () => { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test("indicator kinds: real indicators only, so the tool is not a substring oracle", () => {
  assert.deepEqual(["198.51.100.7", "a@corp.example", "a".repeat(64), "https://x.example/p", "evil.example", "admin", "password=hunter2", "%", ""].map(indicatorKind),
    ["ipv4", "email", "sha256", "uri", "hostname", undefined, undefined, undefined, undefined]);
});

test("prior sightings: window, exclusion of the current event, cross-hook count, no bodies, bounded scan", () => {
  const s = store();
  try {
    s.put("evt_old", "hk_a", NOW - 40 * DAY, { ip: "198.51.100.7" });
    s.put("evt_1", "hk_a", NOW - 3 * DAY, { src: "198.51.100.7", secret_note: "do not leak" });
    s.put("evt_2", "hk_b", NOW - 1 * DAY, { dst: "198.51.100.7" });
    s.put("evt_3", "hk_b", NOW - 1 * DAY + 5, { dst: "198.51.100.70" }); // a longer IP that CONTAINS the indicator
    s.put("evt_now", "hk_a", NOW, { ip: "198.51.100.7" });
    const r = relatedEvents(s.db, "198.51.100.7", { now: NOW, excludeEventId: "evt_now" });
    assert.ok(!("error" in r));
    assert.equal(r.kind, "ipv4");
    // Newest first; evt_now (the event under investigation), evt_old (outside 30 days) and evt_3 (a different IP) excluded.
    assert.deepEqual(r.events.map((e) => e.id), ["evt_2", "evt_1"]);
    assert.equal(r.prior_sightings, 2);
    assert.ok(!JSON.stringify(r).includes("do not leak"), "bodies never leave the store");
    assert.equal(r.hooks, 2);
    assert.equal(r.first_seen, new Date(NOW - 3 * DAY).toISOString());
    const upper = relatedEvents(s.db, "198.51.100.7", { now: NOW, excludeEventId: "evt_now", windowDays: 5 });
    assert.ok(!("error" in upper) && upper.prior_sightings === 2);
    assert.deepEqual(relatedEvents(s.db, "admin", { now: NOW }), { error: "not an indicator (IPv4, email, hash, URL or hostname)" });
    const capped = relatedEvents(s.db, "198.51.100.7", { now: NOW, scan: 2 });
    assert.ok(!("error" in capped) && capped.truncated && capped.scanned === 2);
  } finally { s.done(); }
});

test("a byte budget bounds one lookup however large the senders make their events, and the answer says it is partial", () => {
  const s = store();
  try {
    for (let i = 0; i < 10; i++) s.put(`evt_${i}`, "hk_a", NOW - 10_000 + i, { ip: "198.51.100.7", pad: "x".repeat(1000) });
    const all = relatedEvents(s.db, "198.51.100.7", { now: NOW });
    assert.ok(!("error" in all));
    assert.deepEqual([all.prior_sightings, all.scanned, all.truncated], [10, 10, false]);
    const some = relatedEvents(s.db, "198.51.100.7", { now: NOW, maxBytes: 3500 });
    assert.ok(!("error" in some));
    assert.deepEqual([some.prior_sightings, some.scanned, some.truncated, some.events.map((e) => e.id)], [3, 3, true, ["evt_9", "evt_8", "evt_7"]]);
    const none = relatedEvents(s.db, "198.51.100.7", { now: NOW, maxBytes: 0 });
    assert.ok(!("error" in none) && none.scanned === 0 && none.truncated && none.prior_sightings === 0);
    assert.equal(correlationClaim(JSON.stringify(none)), "ipv4 198.51.100.7: no earlier sighting found, but only the newest 0 event(s) of the last 30 days were read");
    assert.equal(correlationClaim(JSON.stringify(some)), "ipv4 198.51.100.7: seen at least 3 time(s) before in 1 hook(s) (only the newest 3 event(s) of the last 30 days were read)");
    assert.equal(correlationClaim(JSON.stringify(all)), "ipv4 198.51.100.7: seen 10 time(s) before in 1 hook(s) in the last 30 days");
    assert.equal(correlationClaim(JSON.stringify({ ...all, indicator: "[IPV4:0a1b2c3d]" })), "ipv4: seen 10 time(s) before in 1 hook(s) in the last 30 days");
    assert.equal(correlationClaim(JSON.stringify(relatedEvents(s.db, "admin", { now: NOW }))), undefined, "a refused lookup is not a finding");
  } finally { s.done(); }
});

test("built-in tool declaration: read-only, no action/kind, unknown names refused", () => {
  const none = { action: () => undefined };
  assert.ok(isBuiltinTool(RELATED_EVENTS));
  const ok = toolsFromPacks([{ builtin: RELATED_EVENTS }], none);
  assert.deepEqual([ok.errors, ok.tools.map((t) => `${t.name}:${t.kind}:${t.indicator}`)], [[], [`${RELATED_EVENTS}:read:any`]]);
  assert.match(toolsFromPacks([{ builtin: "santo.shell" }], none).errors[0]!, /no built-in tool "santo.shell"/);
  assert.match(toolsFromPacks([{ builtin: RELATED_EVENTS, kind: "act" }], none).errors[0]!, /takes no action or kind/);
});

test("the offline agent correlates and cites the sighting as a finding", async () => {
  const s = store();
  try {
    s.put("evt_1", "hk_a", NOW - DAY, { src_ip: "198.51.100.7" });
    s.put("evt_2", "hk_b", NOW - 2 * DAY, { client: "198.51.100.7" });
    const { tools } = toolsFromPacks([{ builtin: RELATED_EVENTS }], { action: () => undefined });
    const calls: string[] = [];
    const r = await runAgent({ provider: new OfflineProvider(), goal: "investigate", context: { title: "Port scan from external host", src_ip: "198.51.100.7" }, tools, salt: "s",
      exec: async (tool, args) => { calls.push(`${tool} ${args.indicator}`); return relatedEvents(s.db, String(args.indicator), { now: NOW }); } });
    assert.deepEqual(calls, [`${RELATED_EVENTS} 198.51.100.7`], "the real value reached the tool; the model saw a placeholder");
    assert.equal(r.final!.verdict, "suspicious");
    const f = r.final!.findings.find((x) => x.citations.includes("obs-1"));
    assert.equal(f?.claim, "ipv4: seen 2 time(s) before in 2 hook(s) in the last 30 days", "the model saw a placeholder, so the claim names the kind");
    assert.ok(!JSON.stringify(r.observations).includes("198.51.100.7"), "the observation the model saw is pseudonymized");
  } finally { s.done(); }
});
