// Retro-hunt proof: indicators are extracted exactly (no file names, no duplicates inside URLs/emails); the sweep finds
// the other events by token boundary, reports scope and dwell time, and keeps "common" indicators out of the scope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db.ts";
import { extractIndicators, retroHunt } from "./hunt.ts";
import { relatedEvents } from "./correlate.ts";

const DAY = 86_400_000, NOW = 20_000 * DAY;

test("extractIndicators: kinds, order, dedup, and no file names or URL parts", () => {
  const sha = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const got = extractIndicators(JSON.stringify({ src: "203.0.113.7", url: "https://evil.example/payload?x=1", user: "j.doe@corp.example", file: "invoice.pdf", proc: "evil.exe", sha256: sha, again: "203.0.113.7", host: "c2.bad.example." }));
  assert.deepEqual(got.map((x) => [x.kind, x.value]), [["ipv4", "203.0.113.7"], ["uri", "https://evil.example/payload?x=1"], ["email", "j.doe@corp.example"], ["sha256", sha], ["hostname", "c2.bad.example"]]);
  assert.deepEqual(extractIndicators("nothing here, version 1.2.3, port 443"), []);
});

test("retroHunt: scope across sources and dwell time; common indicators are named but kept out of the scope", () => {
  const dir = mkdtempSync(join(tmpdir(), "hf-hunt-"));
  const db = openDb(join(dir, "t.db"));
  try {
    const put = (id: string, hook: string, at: number, body: unknown) => db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)").run(id, hook, at, "POST", Buffer.from(JSON.stringify(body)), "x");
    // 20 routine events that all mention the company domain (common) - the scan needs >= 20 to judge commonness.
    for (let i = 0; i < 20; i++) put(`evt_r${i}`, "hk_proxy", NOW - 2 * DAY + i, { site: "corp.example", user: `u${i}` });
    put("evt_fw", "hk_fw", NOW - 6 * DAY, { allowed: "203.0.113.7", port: 443 });               // first sighting, 6 days earlier
    put("evt_dns", "hk_dns", NOW - 3 * DAY, { query: "c2.bad.example", client: "10.0.0.5" });
    put("evt_near", "hk_fw", NOW - DAY, { allowed: "203.0.113.70" });                          // not a match (token boundary)
    put("evt_alert", "hk_edr", NOW, { title: "Beacon", dst: "203.0.113.7", domain: "c2.bad.example", site: "corp.example" });
    const r = retroHunt(db, "evt_alert", { now: NOW });
    assert.ok(!("error" in r));
    assert.equal(r.indicators, 3);
    assert.deepEqual(r.hits.map((h) => [h.indicator, h.prior_sightings, h.common, h.events]), [
      ["corp.example", 20, true, r.hits[0]!.events], ["203.0.113.7", 1, false, ["evt_fw"]], ["c2.bad.example", 1, false, ["evt_dns"]]]);
    assert.deepEqual(r.common, ["corp.example"]);
    assert.deepEqual(r.scope, { events: 2, hooks: ["hk_dns", "hk_fw"], earliest: new Date(NOW - 6 * DAY).toISOString(), dwell_days: 6 });
    assert.equal(r.summary, `2 of 3 indicator(s) appeared in 2 other event(s) across 2 source(s); earliest ${new Date(NOW - 6 * DAY).toISOString()}, 6 day(s) before this alert. Review those events before closing: the incident may be wider than this alert.`);
    const quiet = retroHunt(db, "evt_near", { now: NOW });
    assert.ok(!("error" in quiet) && quiet.summary === "none of 1 indicator(s) appeared in other events in the last 30 days", JSON.stringify(quiet));
    assert.deepEqual(retroHunt(db, "evt_nope", { now: NOW }), { error: "no such event" });
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

function store(f: (put: (id: string, hook: string, at: number, text: string) => void, db: ReturnType<typeof openDb>) => void) {
  const dir = mkdtempSync(join(tmpdir(), "hf-hunt-"));
  const db = openDb(join(dir, "t.db"));
  try { f((id, hook, at, text) => db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)").run(id, hook, at, "POST", Buffer.from(text), "x"), db); }
  finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
}

test("the single-pass sweep finds exactly what the per-indicator correlation tool finds", () => store((put, db) => {
  const values = ["203.0.113.7", "203.0.113.70", "c2.bad.example", "bad.example", "J.Doe@corp.example", "http://evil.example/a"];
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 120; i++) {
    const v = values[rnd(values.length)]!;
    put(`evt_${i}`, `hk_${rnd(3)}`, NOW - rnd(40) * DAY - i, JSON.stringify({ a: rnd(2) ? v.toUpperCase() : v, b: rnd(3) ? "x" + values[rnd(values.length)] : values[rnd(values.length)] }));
  }
  put("evt_alert", "hk_edr", NOW, values.join(" , "));
  for (const scan of [5000, 25]) {
    const r = retroHunt(db, "evt_alert", { now: NOW, scan, commonShare: 1 });
    assert.ok(!("error" in r));
    const want = extractIndicators(values.join(" , ")).map((i) => relatedEvents(db, i.value, { now: NOW, excludeEventId: "evt_alert", scan, limit: 50 }))
      .flatMap((x) => ("error" in x || !x.prior_sightings ? [] : [[x.indicator, x.prior_sightings, x.hooks, x.first_seen, x.last_seen, x.events.map((e) => e.id)]]));
    const got = r.hits.map((h) => [h.indicator, h.prior_sightings, h.hooks, h.first_seen, h.last_seen, h.events]);
    const byName = (a: unknown[], b: unknown[]) => String(a[0]).localeCompare(String(b[0]));
    assert.ok(want.length >= 3, `the fixture must produce hits (${want.length})`);
    assert.deepEqual(got.sort(byName), want.sort(byName), `scan=${scan}`);
  }
}));

test("the byte budget stops the sweep, and a partial search says so even when nothing was found", () => store((put, db) => {
  put("evt_old", "hk_fw", NOW - 2 * DAY, "seen 203.0.113.7 " + "x".repeat(1000));
  put("evt_new", "hk_fw", NOW - DAY, "y".repeat(1000));
  put("evt_alert", "hk_edr", NOW, "dst 203.0.113.7");
  const all = retroHunt(db, "evt_alert", { now: NOW });
  assert.ok(!("error" in all));
  assert.deepEqual([all.scanned, all.truncated, all.scope.events], [3, false, 1]);
  assert.doesNotMatch(all.summary, /Partial/);
  const cut = retroHunt(db, "evt_alert", { now: NOW, maxBytes: 1500 });
  assert.ok(!("error" in cut));
  assert.deepEqual([cut.scanned, cut.truncated, cut.scope.events], [2, true, 0]);
  assert.equal(cut.summary, "none of 1 indicator(s) appeared in other events in the last 30 days Partial search: only the newest 2 of 3 events in the window were read.");
}));
