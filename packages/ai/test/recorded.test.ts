import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AIError, DECISION_PROVIDERS, PROVIDERS, callContext } from "../src/index.js";
import { at, fixtureFetch, type FixtureResponse } from "./helpers.js";

// Live recordings from scripts/record-fixtures.mjs (16 M4). Each is replayed through the adapter that
// produced it: the request must match and the parsed result (or error kind) must be unchanged.
interface Recording {
  source: string;
  provider: string;
  call: "listModels" | "complete" | "decide";
  args: unknown[];
  exchanges: {
    request: { url: string; method: string; headerNames: string[]; body?: unknown };
    response: FixtureResponse;
  }[];
  result?: unknown;
  error?: { kind: string };
}

const DIR = new URL("./fixtures/recorded/", import.meta.url);
const files = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith(".json")) : [];
const SECRET = /AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}/;

describe.skipIf(files.length === 0)("FR-AI-7/8: recorded live fixtures replay", () => {
  it.each(files)("FR-AI-7: %s replays to the same result", async (f) => {
    const raw = readFileSync(new URL(f, DIR), "utf8");
    expect(raw, "no key material in fixtures").not.toMatch(SECRET);
    const rec = JSON.parse(raw) as Recording;
    expect(rec.source).toMatch(/^Recorded live/);
    const { fetch, requests } = fixtureFetch(...rec.exchanges.map((e) => e.response));
    const ctx = callContext({ fetch, retries: 0, sleep: async () => undefined }, "proxy");
    const adapter =
      (PROVIDERS as Record<string, unknown>)[rec.provider] ??
      (DECISION_PROVIDERS as Record<string, unknown>)[rec.provider];
    const call = (adapter as Record<string, (...a: unknown[]) => Promise<unknown>>)[rec.call];
    expect(call, `${rec.provider}.${rec.call}`).toBeTypeOf("function");
    const run = () =>
      call?.apply(adapter, [...rec.args, "test-key", ctx]) ?? Promise.reject(new Error("no call"));
    if (rec.error) {
      const e: unknown = await run().catch((x: unknown) => x);
      expect(e).toBeInstanceOf(AIError);
      expect(e instanceof AIError && e.kind).toBe(rec.error.kind);
    } else {
      expect(JSON.parse(JSON.stringify(await run()))).toEqual(rec.result);
    }
    expect(requests).toHaveLength(rec.exchanges.length);
    rec.exchanges.forEach((x, i) => {
      expect(requests[i]?.url).toBe(x.request.url);
      expect(requests[i]?.method).toBe(x.request.method);
      expect(Object.keys(requests[i]?.headers ?? {}).sort()).toEqual(x.request.headerNames);
      expect(at(requests[i], "body")).toEqual(x.request.body);
    });
  });
});
