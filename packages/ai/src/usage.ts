import { estimateCost, priceFor } from "./cost.js";
import type { DecisionProviderId, ProviderId, Usage } from "./types.js";

/** One model call as reported to the user and the logs (tokens and cost, never prompt text). */
export interface CallRecord {
  stage: "classify" | "decide" | "compile" | "repair" | "explain" | "suggest" | "moderate";
  provider: ProviderId | DecisionProviderId;
  /** Versioned model id when the provider reports one. */
  model: string;
  usage: Usage;
  /** USD, only when the model's price is known. */
  costUsd?: number;
  ms: number;
}

export function callRecord(
  stage: CallRecord["stage"],
  provider: ProviderId | DecisionProviderId,
  model: string,
  usage: Usage,
  ms: number,
  priceModel: string = model,
): CallRecord {
  const price = priceFor(provider, priceModel);
  return {
    stage,
    provider,
    model,
    usage,
    ms,
    ...(price ? { costUsd: estimateCost(usage, price) } : {}),
  };
}

export function totals(calls: readonly CallRecord[]) {
  const known = calls.every((c) => c.costUsd !== undefined);
  return {
    inputTokens: calls.reduce((n, c) => n + c.usage.inputTokens, 0),
    outputTokens: calls.reduce((n, c) => n + c.usage.outputTokens, 0),
    /** Undefined when any call's price is unknown, so the UI never shows a partial estimate. */
    costUsd: known ? calls.reduce((n, c) => n + (c.costUsd ?? 0), 0) : undefined,
  };
}
