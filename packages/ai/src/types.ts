import { z } from "zod";

export const PROVIDER_IDS = [
  "gemini",
  "anthropic",
  "openai",
  "openrouter",
  "openai_compatible",
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const DECISION_PROVIDER_IDS = ["jev", "gemini_decision"] as const;
export type DecisionProviderId = (typeof DECISION_PROVIDER_IDS)[number];

export const PROVIDER_LABELS: Record<ProviderId | DecisionProviderId, string> = {
  gemini: "Gemini",
  anthropic: "Anthropic",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  openai_compatible: "Custom endpoint",
  jev: "TypeSafe Jev",
  gemini_decision: "Gemini Decision",
};

export type Task = "compile" | "repair" | "suggest" | "explain" | "classify" | "moderate";

export interface Price {
  /** USD per 1M input tokens. */
  in: number;
  /** USD per 1M output tokens (thinking included). */
  out: number;
  /** USD per 1M cached input tokens, when the provider discounts them. */
  cachedIn?: number;
}

export interface ModelInfo {
  id: string;
  label: string;
  contextWindow?: number;
  structuredOutput: boolean;
  recommendedFor: Task[];
  costPer1M?: Price;
  /** True when the provider's live list returned it. */
  live: boolean;
}

export interface Capabilities {
  structuredOutput: boolean;
  jsonMode: boolean;
  latencyMs: number;
  /** Set when the probe call itself failed. */
  error?: string;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
}

export interface JsonSchemaSpec {
  name: string;
  schema: Record<string, unknown>;
}

export interface CompleteRequest {
  model: string;
  system: string;
  messages: Message[];
  schema?: JsonSchemaSpec;
  maxTokens: number;
  temperature?: number;
  /** Mark the system prompt as cacheable where the provider supports explicit caching. */
  cacheHint?: boolean;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
}

export interface CompleteResponse {
  json?: unknown;
  text: string;
  usage: Usage;
  /** Versioned model id reported by the provider, when it gives one. */
  model: string;
  finishReason?: string;
}

export type CallMode = "browser" | "proxy";

/** Everything a call needs besides the key; injected so tests and both runtimes share code. */
export interface CallContext {
  fetch: typeof fetch;
  mode: CallMode;
  /** Custom endpoint base URL (openai_compatible). */
  baseUrl?: string;
  /** Proxy mode: rejects non-public URLs (SSRF guard from @rf/ai/server). Required for custom URLs. */
  urlGuard?: (url: string) => Promise<void>;
  timeoutMs?: number;
  signal?: { readonly aborted: boolean };
  now?: () => number;
  /** Retries for rate_limit/server errors (default 1). */
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface LLMProvider {
  id: ProviderId;
  listModels(key: string, ctx: CallContext): Promise<ModelInfo[]>;
  complete(req: CompleteRequest, key: string, ctx: CallContext): Promise<CompleteResponse>;
  probe(model: string, key: string, ctx: CallContext): Promise<Capabilities>;
}

export const Slot = z.object({
  provider: z.enum(PROVIDER_IDS),
  model: z.string().min(1).max(200),
  key: z.string().max(4096),
  baseUrl: z.url().optional(),
});
export type Slot = z.infer<typeof Slot>;

export const DecisionSlot = z.object({
  provider: z.enum(DECISION_PROVIDER_IDS),
  model: z.string().min(1).max(200),
  key: z.string().min(1).max(4096),
});
export type DecisionSlot = z.infer<typeof DecisionSlot>;

/** Model slots (06): Main for compile/repair/suggest, Fast for explain/classify, optional Decision. */
export const AISettings = z.object({
  main: Slot,
  fast: Slot.optional(),
  decision: DecisionSlot.optional(),
  mode: z.enum(["browser", "proxy"]),
});
export type AISettings = z.infer<typeof AISettings>;
