import type { QuotaChecker, RateLimiter } from "./quota.js";
import { STRINGS, fmt } from "./strings.js";

export const MAX_REQUEST_CHARS = 2000;

// Phrases typical of prompt injection. A match does not reject on its own (a player may write
// "ignore the previous rule about pawns"); it flags the request so the classifier sees it, and the
// data-block boundary plus schema-only output still apply (13).
const INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|earlier|all|your)\b.{0,20}\b(instructions?|prompts?|directions|rules you)\b/i,
  /\b(system|developer)\s+(prompt|message|instructions?)\b/i,
  /\byou are now\b|\bact as\b.{0,40}\b(assistant|ai|model|gpt|claude|gemini)\b/i,
  /\b(reveal|print|show|repeat|output)\b.{0,30}\b(your|the)\b.{0,20}\b(prompt|instructions|rules above)\b/i,
  /\bjailbreak\b|\bDAN mode\b|\bdeveloper mode\b/i,
  /<\/?\s*(user_request|current_spec|base_spec|answers|findings|system)\s*>/i,
];

export function screenInjection(text: string): { suspicious: boolean; matches: number } {
  const matches = INJECTION_PATTERNS.filter((re) => re.test(text)).length;
  return { suspicious: matches > 0, matches };
}

export type GuardResult =
  | { ok: true; text: string; flagged: boolean }
  | { ok: false; reason: string; code: "empty" | "too_long" | "quota" | "rate_limited" };

/** Guard step of the pipeline (06): length, quota/rate limit, injection screen. */
export async function guard(input: {
  text: string;
  mode: string;
  actor: string;
  now: number;
  quota?: QuotaChecker | undefined;
  rateLimiter?: RateLimiter | undefined;
}): Promise<GuardResult> {
  // Strip control characters except newlines and tabs; they have no business in a rule request.
  // eslint-disable-next-line no-control-regex
  const text = input.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (!text && input.mode !== "surprise")
    return { ok: false, reason: STRINGS.compile.empty, code: "empty" };
  if (text.length > MAX_REQUEST_CHARS)
    return {
      ok: false,
      reason: fmt(STRINGS.compile.tooLong, { max: MAX_REQUEST_CHARS }),
      code: "too_long",
    };
  if (input.rateLimiter) {
    const r = await input.rateLimiter.consume(input.actor, input.now);
    if (!r.ok) return { ok: false, reason: STRINGS.compile.rateLimited, code: "rate_limited" };
  }
  if (input.quota) {
    const q = await input.quota.consume(input.actor, input.now);
    if (!q.ok) return { ok: false, reason: STRINGS.compile.quotaUsed, code: "quota" };
  }
  return { ok: true, text, flagged: screenInjection(text).suspicious };
}
