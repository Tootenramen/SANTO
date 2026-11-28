// Prices proof: known models carry their list price, unknown ones are charged as the most expensive (budgets stop early,
// never late), and a priced route makes the router's daily cap trip on real dollars.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRICES, priceFor, UNKNOWN_MODEL_PRICE } from "./prices.ts";
import { RoutedProvider } from "./router.ts";
import { OfflineProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";

test("list prices per model; unknown or date-suffixed ids are priced as the most expensive", () => {
  assert.deepEqual(priceFor("claude-sonnet-5"), { input_per_mtok: 2, output_per_mtok: 10, known: true });
  assert.deepEqual(priceFor("claude-haiku-4-5"), { input_per_mtok: 1, output_per_mtok: 5, known: true });
  assert.deepEqual(UNKNOWN_MODEL_PRICE, { input_per_mtok: 10, output_per_mtok: 50 });
  assert.deepEqual(priceFor("claude-sonnet-5-20990101"), { input_per_mtok: 10, output_per_mtok: 50, known: false });
  assert.equal(priceFor(undefined).known, false);
  for (const [id, p] of Object.entries(PRICES)) assert.ok(p.input_per_mtok > 0 && p.output_per_mtok >= p.input_per_mtok, id);
});

test("a priced route spends real dollars: 10 Sonnet 5 calls of 100k in / 10k out cost $3.00 and trip a $2.50 cap", async () => {
  const sonnet: AIProvider = { name: "anthropic", async complete() { return { text: "{}", model: "claude-sonnet-5", provider: "anthropic", usage: { input_tokens: 100_000, output_tokens: 10_000 } }; } };
  const r = new RoutedProvider([{ provider: sonnet, price: priceFor("claude-sonnet-5"), daily_budget_usd: 2.5 }, { provider: new OfflineProvider() }], { now: () => 1_000 });
  const served: string[] = [];
  for (let i = 0; i < 10; i++) served.push((await r.complete({ system: "s", prompt: "p" })).provider);
  assert.equal(served.filter((p) => p === "anthropic").length, 9, "0.30 per call: the 9th reaches 2.70 >= 2.50, the 10th is skipped");
  assert.equal(served[9], "offline-heuristic");
  assert.equal(RoutedProvider.totals(r.ledger.filter((x) => x.provider === "anthropic")).cost_usd, 2.7);
});

test("the agent's budget_usd trips on real dollars when no price is configured", async () => {
  const { runAgent } = await import("./agent.ts");
  let n = 0;
  // A model that keeps calling a read tool; every completion reports 50k input tokens on Sonnet 5 ($0.10 each).
  const model: AIProvider = { name: "anthropic", async complete() { n++; return { text: JSON.stringify({ call: { tool: "lookup_ip", args: { ip: "198.51.100.4" } } }), model: "claude-sonnet-5", provider: "anthropic", usage: { input_tokens: 50_000, output_tokens: 0 } }; } };
  const tools = [{ name: "lookup_ip", description: "rep", kind: "read" as const, args: { ip: { type: "string" as const } }, required: ["ip"] }];
  const r = await runAgent({ provider: model, goal: "g", context: { ip: "198.51.100.4" }, tools, salt: "s", limits: { budget_usd: 0.15, max_steps: 10, max_tokens: 200_000 }, exec: async () => ({}) });
  assert.equal(r.stop_reason, "budget");
  assert.equal(n, 2, "$0.10 then $0.20 > $0.15: stopped after the second call");
  assert.equal(Math.round(r.usage.cost_usd * 100) / 100, 0.2);
});
