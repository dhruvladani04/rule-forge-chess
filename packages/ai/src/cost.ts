import { CATALOG, DECISION_CATALOG, catalogEntry } from "./catalog.js";
import type { DecisionProviderId, Price, ProviderId, Usage } from "./types.js";

/** USD cost of one call; cached input tokens use the cached price when the provider has one. */
export function estimateCost(usage: Usage, price: Price): number {
  const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens);
  const fresh = usage.inputTokens - cached;
  const cachedPrice = price.cachedIn ?? price.in;
  return (fresh * price.in + cached * cachedPrice + usage.outputTokens * price.out) / 1_000_000;
}

/** Known price for a model, or undefined (then the UI shows no estimate, 06 §Caching and cost). */
export function priceFor(
  provider: ProviderId | DecisionProviderId,
  model: string,
  livePrices?: ReadonlyMap<string, Price>,
): Price | undefined {
  if (provider === "jev" || provider === "gemini_decision") return DECISION_CATALOG[provider].price;
  return livePrices?.get(model) ?? catalogEntry(provider, model)?.price;
}

export const hasPrices = (provider: ProviderId) =>
  CATALOG[provider].models.some((m) => m.price !== undefined);
