import { canonicalJSON, sha256 } from "@rf/spec/core";

/** Result cache (06 §Caching and cost): Redis (Upstash REST) on the server, IndexedDB in the browser. */
export interface Cache {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, ttlMs: number): Promise<void>;
}

export const CACHE_TTL_MS = 7 * 86_400_000;

/**
 * `sha256(promptVersion + normalisedText + specHash + answers)` (06), plus mode and the model,
 * because different models give different results for the same request.
 */
export function cacheKey(parts: {
  promptVersion: string;
  text: string;
  specHash: string | null;
  answers?: unknown;
  mode: string;
  model: string;
}): string {
  const normalisedText = parts.text.trim().replace(/\s+/g, " ");
  return `rf:ai:${sha256(
    canonicalJSON({
      v: parts.promptVersion,
      t: normalisedText,
      s: parts.specHash,
      a: parts.answers ?? null,
      m: parts.mode,
      model: parts.model,
    }),
  )}`;
}

export function memoryCache(now: () => number = Date.now): Cache {
  const store = new Map<string, { value: string; expires: number }>();
  return {
    async get(key) {
      const e = store.get(key);
      if (!e) return undefined;
      if (e.expires <= now()) {
        store.delete(key);
        return undefined;
      }
      return JSON.parse(e.value) as unknown;
    },
    async set(key, value, ttlMs) {
      if (store.size > 1000) store.clear();
      // Stored as JSON so callers never share mutable objects with the cache.
      store.set(key, { value: JSON.stringify(value), expires: now() + ttlMs });
    },
  };
}
