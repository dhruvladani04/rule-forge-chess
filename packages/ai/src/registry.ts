import { geminiDecision, jev } from "./decision/systemOne.js";
import type { DecisionProvider, DecisionRequest, DecisionResponse } from "./decision/types.js";
import { anthropic } from "./providers/anthropic.js";
import { gemini } from "./providers/gemini.js";
import { openai, openrouter } from "./providers/openai.js";
import { openaiCompatible } from "./providers/openaiCompatible.js";
import type {
  AISettings,
  CallContext,
  CallMode,
  CompleteRequest,
  CompleteResponse,
  DecisionProviderId,
  DecisionSlot,
  LLMProvider,
  ProviderId,
  Slot,
} from "./types.js";

export const PROVIDERS: Record<ProviderId, LLMProvider> = {
  gemini,
  anthropic,
  openai,
  openrouter,
  openai_compatible: openaiCompatible,
};

export const DECISION_PROVIDERS: Record<DecisionProviderId, DecisionProvider> = {
  jev,
  gemini_decision: geminiDecision,
};

/** Runtime services; injected so the same code runs in the browser, the server and tests. */
export interface Runtime {
  fetch: typeof fetch;
  urlGuard?: (url: string) => Promise<void>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  retries?: number;
  signal?: { readonly aborted: boolean };
  /** Test seam: replace adapters by id. */
  providers?: Partial<Record<ProviderId, LLMProvider>>;
  decisionProviders?: Partial<Record<DecisionProviderId, DecisionProvider>>;
}

export interface ResolvedSlots {
  main: Slot;
  fast: Slot;
  /** null in browser mode or when unset: decision tasks then use the Fast LLM (06). */
  decision: DecisionSlot | null;
  mode: CallMode;
}

export function resolveSlots(settings: AISettings): ResolvedSlots {
  return {
    main: settings.main,
    fast: settings.fast ?? settings.main,
    decision: settings.mode === "proxy" ? (settings.decision ?? null) : null,
    mode: settings.mode,
  };
}

export function callContext(rt: Runtime, mode: CallMode, baseUrl?: string): CallContext {
  return {
    fetch: rt.fetch,
    mode,
    ...(baseUrl ? { baseUrl } : {}),
    ...(rt.urlGuard ? { urlGuard: rt.urlGuard } : {}),
    ...(rt.now ? { now: rt.now } : {}),
    ...(rt.sleep ? { sleep: rt.sleep } : {}),
    ...(rt.timeoutMs ? { timeoutMs: rt.timeoutMs } : {}),
    ...(rt.retries !== undefined ? { retries: rt.retries } : {}),
    ...(rt.signal ? { signal: rt.signal } : {}),
  };
}

export const providerFor = (rt: Runtime, id: ProviderId): LLMProvider =>
  rt.providers?.[id] ?? PROVIDERS[id];

export async function completeOn(
  rt: Runtime,
  mode: CallMode,
  slot: Slot,
  req: Omit<CompleteRequest, "model">,
): Promise<CompleteResponse> {
  return providerFor(rt, slot.provider).complete(
    { ...req, model: slot.model },
    slot.key,
    callContext(rt, mode, slot.baseUrl),
  );
}

export async function decideOn(
  rt: Runtime,
  slot: DecisionSlot,
  req: Omit<DecisionRequest, "model">,
): Promise<DecisionResponse> {
  const p = rt.decisionProviders?.[slot.provider] ?? DECISION_PROVIDERS[slot.provider];
  return p.decide({ ...req, model: slot.model }, slot.key, callContext(rt, "proxy"));
}
