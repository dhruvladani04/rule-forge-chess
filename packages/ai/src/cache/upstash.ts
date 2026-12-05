import type { Cache } from "./index.js";

/**
 * Server cache on Upstash Redis over its REST API (fetch, so it runs on Vercel and Workers).
 * Each command is a JSON array POSTed to the database URL; the reply is `{ result }`.
 * Cache failures never fail a compile: they read as a miss.
 */
export function upstashCache(opts: { url: string; token: string; fetch: typeof fetch }): Cache {
  const base = opts.url.replace(/\/+$/, "");
  const command = async (args: (string | number)[]): Promise<unknown> => {
    const res = await opts.fetch(base, {
      method: "POST",
      headers: { authorization: `Bearer ${opts.token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!res.ok) throw new Error(`Upstash ${res.status}`);
    const body = (await res.json()) as { result?: unknown; error?: string };
    if (body.error) throw new Error("Upstash error");
    return body.result;
  };
  return {
    async get(key) {
      try {
        const r = await command(["GET", key]);
        return typeof r === "string" ? (JSON.parse(r) as unknown) : undefined;
      } catch {
        return undefined;
      }
    },
    async set(key, value, ttlMs) {
      try {
        await command(["SET", key, JSON.stringify(value), "PX", Math.max(1, Math.round(ttlMs))]);
      } catch {
        /* a cache write failure is not a compile failure */
      }
    },
  };
}
