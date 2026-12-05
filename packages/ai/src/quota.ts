import { PROVIDER_IDS, type ProviderId } from "./types.js";

/**
 * Quotas and rate limits (06 §Caching and cost, FR-AI-6). Interfaces so the server can back them
 * with Redis; in-memory versions for tests and single-process use.
 */
export interface QuotaDecision {
  ok: boolean;
  remaining: number;
  /** Epoch ms when the window resets. */
  resetAt: number;
}

export interface QuotaChecker {
  /** Count one use for `actor` if allowed. */
  consume(actor: string, now: number): Promise<QuotaDecision>;
}

export type RateLimiter = QuotaChecker;

const DAY = 86_400_000;

/** Fixed UTC-day window: `limit` uses per actor per day (platform trial, default 5). */
export function memoryDailyQuota(limit: number): QuotaChecker {
  const used = new Map<string, { day: number; n: number }>();
  return {
    async consume(actor, now) {
      const day = Math.floor(now / DAY);
      const cur = used.get(actor);
      const n = cur && cur.day === day ? cur.n : 0;
      const resetAt = (day + 1) * DAY;
      if (n >= limit) return { ok: false, remaining: 0, resetAt };
      used.set(actor, { day, n: n + 1 });
      if (used.size > 50_000) used.clear();
      return { ok: true, remaining: limit - n - 1, resetAt };
    },
  };
}

/** Sliding one-minute window (proxy mode, default 20 requests per minute per user). */
export function memoryRateLimiter(perMinute: number): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    async consume(actor, now) {
      const recent = (hits.get(actor) ?? []).filter((t) => now - t < 60_000);
      const resetAt = (recent[0] ?? now) + 60_000;
      if (recent.length >= perMinute) return { ok: false, remaining: 0, resetAt };
      recent.push(now);
      hits.set(actor, recent);
      return { ok: true, remaining: perMinute - recent.length, resetAt };
    },
  };
}

export interface PlatformTrialConfig {
  provider: ProviderId;
  key: string;
  model: string;
  dailyQuota: number;
}

/**
 * Platform trial (Q11): off unless PLATFORM_TRIAL_ENABLED is "true" and provider, key and model are
 * all set (06 §As built #7). Returns null when off.
 */
export function platformTrialConfig(
  env: Readonly<Record<string, string | undefined>>,
): PlatformTrialConfig | null {
  if (env.PLATFORM_TRIAL_ENABLED?.trim().toLowerCase() !== "true") return null;
  const provider = env.PLATFORM_LLM_PROVIDER?.trim() as ProviderId | undefined;
  const key = env.PLATFORM_LLM_KEY?.trim();
  const model = env.PLATFORM_LLM_MODEL?.trim();
  if (!provider || !PROVIDER_IDS.includes(provider) || !key || !model) return null;
  const q = Number(env.PLATFORM_TRIAL_DAILY_QUOTA ?? 5);
  return { provider, key, model, dailyQuota: Number.isInteger(q) && q > 0 ? q : 5 };
}
