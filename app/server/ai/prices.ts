// Per-model list prices (USD per million tokens, Anthropic first-party API) so the cost ledger, the agent's budget_usd
// cap and the router's daily budget measure real money. Without a price every call was recorded as $0 and no dollar
// cap could ever trip. Source: Anthropic model table as cached by the claude-api reference on 2026-06-24; re-check
// when adding a model. Cache reads/writes and partner clouds (Bedrock, Vertex) are priced differently and not modelled.
import type { Price } from "./agent.ts";

export const PRICES: Record<string, Price> = {
  "claude-fable-5-1": { input_per_mtok: 10, output_per_mtok: 50 },
  "claude-fable-5": { input_per_mtok: 10, output_per_mtok: 50 },
  "claude-opus-5-5": { input_per_mtok: 4, output_per_mtok: 20 },
  "claude-opus-5": { input_per_mtok: 5, output_per_mtok: 25 },
  "claude-opus-4-8": { input_per_mtok: 5, output_per_mtok: 25 },
  "claude-sonnet-5": { input_per_mtok: 2, output_per_mtok: 10 },
  "claude-sonnet-4-6": { input_per_mtok: 3, output_per_mtok: 15 },
  "claude-haiku-4-5": { input_per_mtok: 1, output_per_mtok: 5 },
};

/** The most expensive known price: what an unknown model is charged, so a budget errs toward stopping early. */
export const UNKNOWN_MODEL_PRICE: Price = Object.values(PRICES).reduce((a, b) =>
  b.input_per_mtok + b.output_per_mtok > a.input_per_mtok + a.output_per_mtok ? b : a);

/** Price for a model id. Exact ids only (a date-suffixed or unknown id is priced as the most expensive model, `known: false`). */
export function priceFor(model: string | undefined): Price & { known: boolean } {
  const p = model ? PRICES[model] : undefined;
  return p ? { ...p, known: true } : { ...UNKNOWN_MODEL_PRICE, known: false };
}

/** Offline triage is local code: it costs nothing. */
export const OFFLINE_PRICE: Price = { input_per_mtok: 0, output_per_mtok: 0 };

/** The price of one completion when the caller configured none: a known model id is billed at list price; an unknown
 *  model from the Anthropic adapter at the most expensive price (fail toward stopping); anything else (offline, a
 *  local or test provider) at zero. */
export function completionPrice(c: { provider?: string; model?: string }): Price {
  if (c.model && PRICES[c.model]) return PRICES[c.model]!;
  return c.provider === "anthropic" ? UNKNOWN_MODEL_PRICE : OFFLINE_PRICE;
}
