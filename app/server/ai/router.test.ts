// AI-4 proof: fallback order, per-call timeout, circuit breaker (open, skip, half-open trial, re-open, recovery) and the
// token/cost ledger, all against flaky mock providers with an injected clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RoutedProvider } from "./router.ts";
import { OfflineProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";

function flaky(name: string, plan: ("ok" | "fail" | "hang")[], usage?: { input_tokens: number; output_tokens: number }) {
  let i = 0;
  const p: AIProvider & { calls: number } = { name, calls: 0, async complete() {
    p.calls++;
    const step = plan[Math.min(i++, plan.length - 1)];
    if (step === "fail") throw new Error(`${name} HTTP 529`);
    if (step === "hang") return new Promise(() => {});
    return { text: `{"from":"${name}"}`, model: `${name}-m`, provider: name, usage };
  } };
  return p;
}
const REQ = { system: "s", prompt: "p".repeat(400) };

test("falls back in order and records every attempt", async () => {
  const a = flaky("primary", ["fail"]), b = flaky("secondary", ["ok"], { input_tokens: 1000, output_tokens: 200 });
  const r = new RoutedProvider([{ provider: a }, { provider: b, price: { input_per_mtok: 3, output_per_mtok: 15 } }]);
  const c = await r.complete(REQ);
  assert.equal(c.provider, "secondary");
  assert.deepEqual(r.ledger.map((x) => [x.provider, x.ok, x.error ?? null]), [["primary", false, "primary HTTP 529"], ["secondary", true, null]]);
  assert.equal(r.ledger[1]!.cost_usd, 0.006);
  assert.deepEqual(RoutedProvider.totals(r.ledger), { calls: 1, failures: 1, skipped: 0, input_tokens: 1000, output_tokens: 200, cost_usd: 0.006 });
});

test("a hung provider times out and the next route answers", async () => {
  const r = new RoutedProvider([{ provider: flaky("slow", ["hang"]), timeout_ms: 20 }, { provider: new OfflineProvider() }]);
  const t0 = Date.now();
  const c = await r.complete({ system: "s", prompt: "Triage\n<untrusted_data>\nransomware\n</untrusted_data>" });
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(c.provider, "offline-heuristic");
  assert.equal(r.ledger[0]!.error, "timeout after 20ms");
  assert.equal(r.ledger[1]!.estimated, true, "offline usage is estimated, and says so");
  assert.ok(c.usage!.input_tokens > 0);
});

test("circuit breaker: opens after 3 failures, skips while open, half-open trial re-opens on failure, closes on success", async () => {
  let now = 1_000_000;
  const a = flaky("primary", ["fail", "fail", "fail", "fail", "ok"]), b = flaky("backup", ["ok"]);
  const r = new RoutedProvider([{ provider: a }, { provider: b }], { failure_threshold: 3, cooldown_ms: 60_000, now: () => now });
  for (let i = 0; i < 3; i++) await r.complete(REQ);
  assert.equal(r.state("primary"), "open");
  await r.complete(REQ);
  assert.equal(a.calls, 3, "open circuit: primary not called");
  assert.equal(r.ledger.filter((x) => x.skipped).length, 1);
  now += 60_000;
  assert.equal(r.state("primary"), "half-open");
  await r.complete(REQ); // trial fails -> open again immediately
  assert.equal(a.calls, 4);
  assert.equal(r.state("primary"), "open");
  now += 60_000;
  const c = await r.complete(REQ); // trial succeeds -> closed
  assert.equal(c.provider, "primary");
  assert.equal(r.state("primary"), "closed");
});

test("all routes failing is an error that names each cause; config is validated", async () => {
  const r = new RoutedProvider([{ provider: flaky("a", ["fail"]) }, { provider: flaky("b", ["fail"]) }]);
  await assert.rejects(r.complete(REQ), /all AI providers failed: a: a HTTP 529; b: b HTTP 529/);
  assert.throws(() => new RoutedProvider([]), /at least one route/);
  assert.throws(() => new RoutedProvider([{ provider: flaky("x", ["ok"]) }, { provider: flaky("x", ["ok"]) }]), /unique/);
});

test("daily budget: a route that reached its UTC-day spend is skipped until midnight, seeded after a restart", async () => {
  const DAY = 86_400_000, T0 = 20_000 * DAY + 3_600_000; // 01:00 UTC
  let now = T0;
  const paid = flaky("paid", ["ok"], { input_tokens: 1_000_000, output_tokens: 0 }); // $3.00 per call at the price below
  const price = { input_per_mtok: 3, output_per_mtok: 0 };
  const seeds: [string, number][] = [];
  const r = new RoutedProvider([{ provider: paid, price, daily_budget_usd: 5 }, { provider: new OfflineProvider() }],
    { now: () => now, spentSince: (p, d) => { seeds.push([p, d]); return 0; } });
  const who = async () => (await r.complete(REQ)).provider;
  assert.deepEqual([await who(), await who(), await who()], ["paid", "paid", "offline-heuristic"], "$3, $6 (overshoot by one call), then skipped");
  assert.equal(r.spentToday("paid"), 6);
  assert.deepEqual(r.ledger.filter((x) => x.skipped).map((x) => [x.provider, x.error, x.cost_usd]), [["paid", "daily budget reached", 0]]);
  assert.equal(paid.calls, 2);
  now = T0 + DAY; // next UTC day
  assert.equal(await who(), "paid");
  assert.deepEqual(seeds.filter(([p]) => p === "paid"), [["paid", 20_000 * DAY], ["paid", 20_001 * DAY]], "seeded once per provider per day");

  // After a restart the day's spend comes from the store, not from zero.
  const r2 = new RoutedProvider([{ provider: paid, price, daily_budget_usd: 5 }, { provider: new OfflineProvider() }], { now: () => now, spentSince: () => 5.5 });
  assert.equal((await r2.complete(REQ)).provider, "offline-heuristic");
  let broken = true;
  const r3 = new RoutedProvider([{ provider: paid, price, daily_budget_usd: 5 }, { provider: new OfflineProvider() }],
    { now: () => now, spentSince: () => { if (broken) throw new Error("db closed"); return 1; } });
  assert.equal((await r3.complete(REQ)).provider, "offline-heuristic", "unknown spend fails closed");
  broken = false;
  assert.equal((await r3.complete(REQ)).provider, "paid", "and is re-read on the next call");
  assert.equal(r3.spentToday("paid"), 4);
  // A route without a budget never consults the store before calling, and a broken store never breaks a call.
  const r4 = new RoutedProvider([{ provider: paid, price }], { now: () => now, spentSince: () => { throw new Error("db closed"); } });
  assert.equal((await r4.complete(REQ)).provider, "paid");
  assert.throws(() => new RoutedProvider([{ provider: paid, daily_budget_usd: -1 }]), /must be a number >= 0/);
  assert.throws(() => new RoutedProvider([{ provider: paid, daily_budget_usd: Number.NaN }]), /must be a number >= 0/);
});

// A caller that must no longer send (a removed tenant's halted engine) says so through the request: a call already begun
// is the provider's, but the router must not carry the same prompt on to another one.
test("once the request says stopped, no further route is tried", async () => {
  for (const first of ["fail", "hang"] as const) {
    let stopped = false;
    const a = flaky("primary", [first]), b = flaky("secondary", ["ok"]);
    const wrapped: AIProvider = { name: a.name, complete: (req) => { stopped = true; return a.complete(req); } };
    const r = new RoutedProvider([{ provider: wrapped, timeout_ms: 20 }, { provider: b }]);
    await assert.rejects(r.complete({ ...REQ, stopped: () => stopped }), /^Error: stopped: no further AI route is tried/);
    assert.deepEqual([a.calls, b.calls], [1, 0], first);
    assert.deepEqual(r.ledger.map((x) => [x.provider, x.ok]), [["primary", false]], "the call that did go out is still recorded");
  }
});

test("a request already stopped reaches no route; one that is not stopped falls back as before", async () => {
  const a = flaky("primary", ["fail"]), b = flaky("secondary", ["ok"]);
  const r = new RoutedProvider([{ provider: a }, { provider: b }]);
  await assert.rejects(r.complete({ ...REQ, stopped: () => true }), /^Error: stopped: no further AI route is tried/);
  assert.deepEqual([a.calls, b.calls, r.ledger.length], [0, 0, 0]);
  assert.equal((await r.complete({ ...REQ, stopped: () => false })).provider, "secondary");
});

test("triageFirst reorders only requests marked triage, falls back, and shares the breaker", async () => {
  const seen: string[] = [];
  let down = false;
  const fake = (name: string) => ({ provider: { name, async complete() {
    seen.push(name);
    if (down && name === "verde") throw new Error("off");
    return { text: "x", model: "m", provider: name };
  } } });
  const r = new RoutedProvider([fake("labase"), fake("verde")], { triageFirst: "verde", failure_threshold: 1 });
  const ask = async (triage?: boolean) => { seen.length = 0; await r.complete({ system: "s", prompt: "p", triage }); return seen.join(","); };
  assert.equal(await ask(true), "verde");
  assert.equal(await ask(), "labase");
  down = true;
  assert.equal(await ask(true), "verde,labase");
  assert.equal(await ask(true), "labase", "the open breaker skips VERDE");
});
