import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  CATALOG,
  PROMPT_VERSION,
  Run,
  cacheKey,
  estimateCost,
  indexedDbCache,
  memoryCache,
  memoryDailyQuota,
  memoryRateLimiter,
  platformTrialConfig,
  priceFor,
  totals,
  upstashCache,
} from "../src/index.js";
import { fixtureFetch } from "./helpers.js";

describe("06: cache", () => {
  const base = {
    promptVersion: PROMPT_VERSION,
    text: "Knights leap",
    specHash: "abc",
    mode: "edit",
    model: "gemini:m",
  };

  it("06: the key normalises whitespace and changes with prompt version, spec, answers and model", () => {
    const k = cacheKey(base);
    expect(cacheKey({ ...base, text: "  Knights   leap " })).toBe(k);
    expect(cacheKey({ ...base, promptVersion: "compile.v99" })).not.toBe(k);
    expect(cacheKey({ ...base, specHash: "def" })).not.toBe(k);
    expect(cacheKey({ ...base, answers: [{ q: "a", answer: "b" }] })).not.toBe(k);
    expect(cacheKey({ ...base, model: "gemini:other" })).not.toBe(k);
    expect(k).toMatch(/^rf:ai:[0-9a-f]{64}$/);
  });

  it("06: memory cache expires entries and returns copies", async () => {
    let t = 0;
    const c = memoryCache(() => t);
    const v = { a: 1 };
    await c.set("k", v, 100);
    v.a = 2;
    expect(await c.get("k")).toEqual({ a: 1 });
    t = 100;
    expect(await c.get("k")).toBeUndefined();
  });

  it("06: IndexedDB cache stores and expires results (browser)", async () => {
    let t = 0;
    const c = indexedDbCache(indexedDB, { dbName: "rf-test", now: () => t });
    await c.set("k", { status: "ok" }, 50);
    expect(await c.get("k")).toEqual({ status: "ok" });
    t = 60;
    expect(await c.get("k")).toBeUndefined();
  });

  it("06: Upstash REST cache sends SET … PX and GET; failures read as a miss", async () => {
    const { fetch, requests } = fixtureFetch(
      { status: 200, body: { result: "OK" } },
      { status: 200, body: { result: JSON.stringify({ status: "ok" }) } },
      { status: 500, body: { error: "down" } },
    );
    const c = upstashCache({ url: "https://eu1.upstash.io/", token: "tok", fetch });
    await c.set("k", { status: "ok" }, 1000);
    expect(await c.get("k")).toEqual({ status: "ok" });
    expect(await c.get("k")).toBeUndefined();
    expect(requests[0]?.url).toBe("https://eu1.upstash.io");
    expect(requests[0]?.headers.authorization).toBe("Bearer tok");
    expect(requests[0]?.body).toEqual(["SET", "k", '{"status":"ok"}', "PX", 1000]);
    expect(requests[1]?.body).toEqual(["GET", "k"]);
  });
});

describe("FR-AI-6: quota, rate limit and platform trial", () => {
  it("FR-AI-6: daily quota per actor resets at the next UTC day", async () => {
    const q = memoryDailyQuota(2);
    const day = 86_400_000;
    expect(await q.consume("a", 10)).toMatchObject({ ok: true, remaining: 1 });
    expect(await q.consume("a", 20)).toMatchObject({ ok: true, remaining: 0 });
    expect(await q.consume("a", 30)).toMatchObject({ ok: false, resetAt: day });
    expect((await q.consume("b", 30)).ok).toBe(true);
    expect((await q.consume("a", day + 1)).ok).toBe(true);
  });

  it("FR-AI-6: sliding one-minute rate limit", async () => {
    const r = memoryRateLimiter(2);
    expect((await r.consume("u", 0)).ok).toBe(true);
    expect((await r.consume("u", 1000)).ok).toBe(true);
    expect((await r.consume("u", 2000)).ok).toBe(false);
    expect((await r.consume("u", 60_001)).ok).toBe(true);
  });

  it("FR-AI-6/Q11: the platform trial is off by default and needs the flag plus all three variables", () => {
    const env = { PLATFORM_LLM_PROVIDER: "gemini", PLATFORM_LLM_KEY: "k", PLATFORM_LLM_MODEL: "m" };
    expect(platformTrialConfig({})).toBeNull();
    expect(platformTrialConfig(env)).toBeNull();
    expect(platformTrialConfig({ ...env, PLATFORM_TRIAL_ENABLED: "false" })).toBeNull();
    expect(
      platformTrialConfig({ ...env, PLATFORM_TRIAL_ENABLED: "true", PLATFORM_LLM_KEY: "" }),
    ).toBeNull();
    expect(
      platformTrialConfig({
        ...env,
        PLATFORM_TRIAL_ENABLED: "true",
        PLATFORM_LLM_PROVIDER: "nope",
      }),
    ).toBeNull();
    expect(platformTrialConfig({ ...env, PLATFORM_TRIAL_ENABLED: "true" })).toEqual({
      provider: "gemini",
      key: "k",
      model: "m",
      dailyQuota: 5,
    });
    expect(
      platformTrialConfig({
        ...env,
        PLATFORM_TRIAL_ENABLED: "TRUE",
        PLATFORM_TRIAL_DAILY_QUOTA: "3",
      })?.dailyQuota,
    ).toBe(3);
  });
});

describe("NFR-7: cost estimates", () => {
  it("NFR-7: tokens × price, cached input at the cached price", () => {
    expect(estimateCost({ inputTokens: 1_000_000, outputTokens: 0 }, { in: 2, out: 8 })).toBe(2);
    expect(
      estimateCost(
        { inputTokens: 1_000_000, outputTokens: 500_000, cachedInputTokens: 400_000 },
        { in: 1, out: 4, cachedIn: 0.1 },
      ),
    ).toBeCloseTo(0.6 + 0.04 + 2);
  });

  it("NFR-7: prices come from the catalog with a date and source; unknown models have none", () => {
    expect(priceFor("gemini", "gemini-3.8-flash")).toEqual({
      in: 0.75,
      out: 3.75,
      cachedIn: 0.075,
    });
    expect(priceFor("gemini", "models/gemini-3.8-flash")).toBeDefined();
    expect(priceFor("anthropic", "anything")).toBeUndefined();
    expect(priceFor("jev", "jev-1.14.0")?.in).toBe(0.042);
    for (const c of Object.values(CATALOG)) {
      expect(c.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.source.length).toBeGreaterThan(5);
    }
  });

  it("NFR-7: totals hide the cost when any call's price is unknown", () => {
    const u = { inputTokens: 10, outputTokens: 5 };
    expect(
      totals([{ stage: "compile", provider: "gemini", model: "m", usage: u, ms: 1, costUsd: 0.5 }])
        .costUsd,
    ).toBe(0.5);
    expect(
      totals([
        { stage: "compile", provider: "gemini", model: "m", usage: u, ms: 1, costUsd: 0.5 },
        { stage: "repair", provider: "anthropic", model: "x", usage: u, ms: 1 },
      ]).costUsd,
    ).toBeUndefined();
  });
});

describe("06: Run (await + async iteration)", () => {
  it("06: late iterators replay every event; rejections reach await but not the iterator", async () => {
    const run = new Run<number, string>(async (emit) => {
      emit(1);
      await Promise.resolve();
      emit(2);
      return "done";
    });
    expect(await run).toBe("done");
    const seen: number[] = [];
    for await (const e of run) seen.push(e);
    expect(seen).toEqual([1, 2]);
    const bad = new Run<number, string>(async (emit) => {
      emit(1);
      throw new Error("boom");
    });
    const events: number[] = [];
    for await (const e of bad) events.push(e);
    expect(events).toEqual([1]);
    await expect(bad).rejects.toThrow("boom");
  });
});
