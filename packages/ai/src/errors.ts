import { STRINGS, fmt } from "./strings.js";
import { PROVIDER_LABELS, type DecisionProviderId, type ProviderId } from "./types.js";

export type AIErrorKind = keyof typeof STRINGS.errors;

/** One error type for every provider (06): the UI shows `message`, logs may show `detail`. */
export class AIError extends Error {
  readonly kind: AIErrorKind;
  readonly provider: ProviderId | DecisionProviderId;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;
  /** Provider's own message, scrubbed of secrets. Never contains a key. */
  readonly detail: string | undefined;

  constructor(
    kind: AIErrorKind,
    provider: ProviderId | DecisionProviderId,
    opts: { status?: number; retryAfterMs?: number; detail?: string } = {},
  ) {
    super(fmt(STRINGS.errors[kind], { provider: PROVIDER_LABELS[provider] }));
    this.name = "AIError";
    this.kind = kind;
    this.provider = provider;
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
    this.detail = opts.detail === undefined ? undefined : scrub(opts.detail).slice(0, 500);
  }

  toJSON() {
    return {
      name: this.name,
      kind: this.kind,
      provider: this.provider,
      status: this.status,
      message: this.message,
      detail: this.detail,
    };
  }
}

// Shapes of common API keys and auth values; scrubbed from anything we keep (13).
const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /([?&](?:key|api_key|apikey|token)=)[^&\s"']+/gi,
  /("?(?:api[_-]?key|x-api-key|x-goog-api-key|authorization)"?\s*[:=]\s*"?)[^"\s,}]+/gi,
];

/** Remove secrets from text. Pass known keys to scrub them verbatim as well. */
export function scrub(text: string, keys: readonly string[] = []): string {
  let out = text;
  for (const k of keys) if (k.length >= 6) out = out.split(k).join("[redacted]");
  for (const re of SECRET_PATTERNS)
    out = out.replace(re, (_m, prefix?: string) =>
      typeof prefix === "string" ? `${prefix}[redacted]` : "[redacted]",
    );
  return out;
}

const QUOTA_WORDS =
  /insufficient_quota|quota|billing|credit|payment|exceeded your current|spend limit/i;
const BLOCK_WORDS = /safety|blocked|prohibited|content_filter|blocklist|harm/i;
const AUTH_WORDS = /api[_ ]?key[_ ]?invalid|api key not valid|invalid[_ ]api[_ ]key|unauthori/i;
const MODEL_WORDS = /model[_ ]not[_ ]found|no such model|unknown model|does not exist/i;

/** Map an HTTP failure to an AIError kind (shared by every adapter; adapters may refine). */
export function classifyHttp(status: number, bodyText: string): AIErrorKind {
  if (status === 401) return "auth";
  if (status === 403) return QUOTA_WORDS.test(bodyText) ? "quota" : "auth";
  if (status === 402) return "quota";
  if (status === 404) return "model_not_found";
  if (status === 408 || status === 504) return "timeout";
  if (status === 429) return QUOTA_WORDS.test(bodyText) ? "quota" : "rate_limit";
  if (status === 400 || status === 422 || status === 413) {
    if (AUTH_WORDS.test(bodyText)) return "auth";
    if (MODEL_WORDS.test(bodyText)) return "model_not_found";
    if (BLOCK_WORDS.test(bodyText)) return "blocked";
    return "bad_request";
  }
  if (status >= 500) return "server";
  return "bad_request";
}

export const isAIError = (e: unknown): e is AIError => e instanceof AIError;
