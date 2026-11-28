// Anthropic adapter proof (against a local mock of the Messages API): room for adaptive thinking (max_tokens 8192, not
// 1024), a refused or truncated reply is a FAILURE carrying its billed usage (never a short answer), and the router then
// falls back to offline triage while the ledger counts what the failed call cost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AnthropicProvider, OfflineProvider, SYSTEM_GUARD } from "./provider.ts";
import { RoutedProvider } from "./router.ts";
import { listen } from "../../tests/helpers.ts";

test("refusal and max_tokens are failures with usage; the router falls back and bills them", async () => {
  const replies = [
    { stop_reason: "refusal", stop_details: { category: "cyber" }, content: [], usage: { input_tokens: 1000, output_tokens: 0 } },
    { stop_reason: "max_tokens", content: [{ type: "text", text: '{"final":{"verdict":"mal' }], usage: { input_tokens: 2000, output_tokens: 8192 } },
    { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: '{"severity":"high"}' }], usage: { input_tokens: 500, output_tokens: 20 } },
  ];
  const bodies: { max_tokens: number; model: string }[] = [];
  let i = 0;
  const mock = await listen((req, res) => {
    let b = ""; req.on("data", (c) => (b += c));
    req.on("end", () => { bodies.push(JSON.parse(b)); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ model: "claude-sonnet-5", ...replies[Math.min(i++, replies.length - 1)] })); });
  });
  try {
    const a = new AnthropicProvider({ apiKey: "k", baseUrl: mock.url, allowPrivate: true });
    await assert.rejects(a.complete({ system: SYSTEM_GUARD, prompt: "x" }), (e: Error & { usage?: unknown }) => {
      assert.equal(e.message, "anthropic refused (cyber)");
      assert.deepEqual(e.usage, { input_tokens: 1000, output_tokens: 0 });
      return true;
    });
    assert.equal(bodies[0]!.max_tokens, 8192, "adaptive thinking counts toward max_tokens: 1024 was too small");
    assert.equal(bodies[0]!.model, "claude-sonnet-5");

    const r = new RoutedProvider([{ provider: a }, { provider: new OfflineProvider() }], { now: () => 1 });
    const c = await r.complete({ system: SYSTEM_GUARD, prompt: "Triage\n<untrusted_data>\nransomware\n</untrusted_data>" });
    assert.equal(c.provider, "offline-heuristic", "a truncated reply is never used");
    // 2000 in x $2/M + 8192 out x $10/M = $0.08592 at Sonnet 5 list price, billed although it failed.
    const usd = (x: number) => Math.round(x * 1e6) / 1e6;
    assert.deepEqual([r.ledger[0]!.ok, r.ledger[0]!.error, usd(r.ledger[0]!.cost_usd)], [false, "anthropic reply truncated at max_tokens 8192", 0.08592]);
    assert.equal(RoutedProvider.totals(r.ledger).cost_usd, 0.08592);
    assert.equal(usd(r.spentToday("anthropic")), 0.08592);

    const ok = await a.complete({ system: SYSTEM_GUARD, prompt: "x" });
    assert.deepEqual([ok.text, ok.model, ok.usage], ['{"severity":"high"}', "claude-sonnet-5", { input_tokens: 500, output_tokens: 20 }], "thinking blocks are not text");
    assert.equal(new AnthropicProvider({ apiKey: "k", maxTokens: 10 }).maxTokens, 256);
    assert.equal(new AnthropicProvider({ apiKey: "k", maxTokens: 1e9 }).maxTokens, 32_000);
  } finally { await mock.close(); }
});
