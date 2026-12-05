import { describe, expect, it } from "vitest";
import {
  AIError,
  ENVELOPE_SCHEMA,
  anthropic,
  gemini,
  openai,
  openaiCompatible,
  openrouter,
  resolveSlots,
  type AIErrorKind,
  type CompleteRequest,
  type LLMProvider,
} from "../src/index.js";
import { at, ctxWith, fixtureFetch, loadFixtures, type FixtureResponse } from "./helpers.js";

const G = loadFixtures("gemini");
const A = loadFixtures("anthropic");
const O = loadFixtures("openai");
const KEY = "AIzaTESTKEY0123456789abcdefghijkl";

const req = (extra: Partial<CompleteRequest> = {}): CompleteRequest => ({
  model: "test-model",
  system: "SYS",
  messages: [{ role: "user", content: "hello" }],
  schema: ENVELOPE_SCHEMA,
  maxTokens: 500,
  ...extra,
});

async function errorKind(
  p: LLMProvider,
  fx: FixtureResponse,
  extra: Partial<Parameters<typeof ctxWith>[1]> = {},
): Promise<AIError> {
  const { fetch } = fixtureFetch(fx);
  try {
    await p.complete(req(), KEY, ctxWith(fetch, extra));
  } catch (e) {
    expect(e).toBeInstanceOf(AIError);
    return e as AIError;
  }
  throw new Error("expected an error");
}

describe("FR-AI-7/8: Gemini adapter", () => {
  it("FR-AI-8: maps the envelope schema to responseJsonSchema, key in a header, never the URL", async () => {
    const { fetch, requests } = fixtureFetch(G.complete_ok as FixtureResponse);
    const r = await gemini.complete(req({ model: "models/gemini-3.8-flash" }), KEY, ctxWith(fetch));
    const sent = requests[0];
    expect(sent?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
    );
    expect(sent?.url).not.toContain(KEY);
    expect(sent?.headers["x-goog-api-key"]).toBe(KEY);
    const body = sent?.body;
    expect(at(body, "systemInstruction.parts[0].text")).toBe("SYS");
    expect(at(body, "contents")).toEqual([{ role: "user", parts: [{ text: "hello" }] }]);
    expect(at(body, "generationConfig.responseMimeType")).toBe("application/json");
    expect(at(body, "generationConfig.responseJsonSchema")).toEqual(ENVELOPE_SCHEMA.schema);
    expect(r.json).toEqual({ answer: "pong" });
    // Thinking tokens count as output; cached tokens are reported.
    expect(r.usage).toEqual({ inputTokens: 21, outputTokens: 46, cachedInputTokens: 10 });
    expect(r.model).toBe("gemini-3.8-flash-001");
  });

  it("FR-AI-8: ignores thought parts and reads fenced JSON", async () => {
    const { fetch } = fixtureFetch(G.complete_thought_parts as FixtureResponse);
    const r = await gemini.complete(req(), KEY, ctxWith(fetch));
    expect(r.json).toEqual({ answer: "pong" });
  });

  it("FR-AI-8: a truncated JSON answer is invalid_output, safety blocks are blocked", async () => {
    expect((await errorKind(gemini, G.complete_truncated as FixtureResponse)).kind).toBe(
      "invalid_output",
    );
    expect((await errorKind(gemini, G.prompt_blocked as FixtureResponse)).kind).toBe("blocked");
    expect((await errorKind(gemini, G.candidate_blocked as FixtureResponse)).kind).toBe("blocked");
  });

  const cases: [string, AIErrorKind][] = [
    ["error_bad_key", "auth"],
    ["error_permission", "auth"],
    ["error_not_found", "model_not_found"],
    ["error_rate", "rate_limit"],
    ["error_quota", "quota"],
    ["error_rate_minute", "rate_limit"],
    ["error_server", "server"],
    ["error_interactions_style", "quota"],
  ];
  for (const [fx, kind] of cases)
    it(`FR-AI-7: ${fx} → ${kind}, with a friendly message`, async () => {
      const e = await errorKind(gemini, G[fx] as FixtureResponse);
      expect(e.kind).toBe(kind);
      expect(e.message).toContain("Gemini");
    });

  it("FR-AI-7: rate limits retry once after Retry-After, then succeed", async () => {
    const waits: number[] = [];
    const { fetch, requests } = fixtureFetch(
      G.error_rate as FixtureResponse,
      G.complete_ok as FixtureResponse,
    );
    const r = await gemini.complete(
      req(),
      KEY,
      ctxWith(fetch, { retries: 1, sleep: async (ms) => void waits.push(ms) }),
    );
    expect(r.json).toEqual({ answer: "pong" });
    expect(requests).toHaveLength(2);
    expect(waits).toEqual([2000]);
  });

  it("FR-AI-7: a per-minute 429 waits for the body's RetryInfo delay, then succeeds", async () => {
    const waits: number[] = [];
    const { fetch } = fixtureFetch(
      G.error_rate_minute as FixtureResponse,
      G.complete_ok as FixtureResponse,
    );
    const r = await gemini.complete(
      req(),
      KEY,
      ctxWith(fetch, { retries: 1, sleep: async (ms) => void waits.push(ms) }),
    );
    expect(r.json).toEqual({ answer: "pong" });
    expect(waits).toEqual([12_000]);
  });

  it("FR-AI-8: listModels follows pages, keeps generateContent models, merges the catalog", async () => {
    const { fetch, requests } = fixtureFetch(
      G.list_page1 as FixtureResponse,
      G.list_page2 as FixtureResponse,
    );
    const models = await gemini.listModels(KEY, ctxWith(fetch));
    expect(requests[1]?.url).toContain("pageToken=p2");
    expect(models.map((m) => m.id)).toEqual(["gemini-3.8-flash", "gemini-9-experimental"]);
    expect(models[0]?.costPer1M).toEqual({ in: 0.75, out: 3.75, cachedIn: 0.075 });
    expect(models[0]?.recommendedFor).toContain("compile");
    expect(models[1]?.costPer1M).toBeUndefined();
  });

  it("FR-AI-8: probe reports structured output and rethrows key problems", async () => {
    let t = 0;
    const ok = fixtureFetch(G.complete_ok as FixtureResponse);
    const caps = await gemini.probe(
      "gemini-3.8-flash",
      KEY,
      ctxWith(ok.fetch, { now: () => (t += 100) }),
    );
    expect(caps).toEqual({ structuredOutput: true, jsonMode: true, latencyMs: 100 });
    const bad = fixtureFetch(G.error_bad_key as FixtureResponse);
    await expect(gemini.probe("x", KEY, ctxWith(bad.fetch))).rejects.toMatchObject({
      kind: "auth",
    });
    const trunc = fixtureFetch(G.complete_truncated as FixtureResponse);
    const c2 = await gemini.probe("x", KEY, ctxWith(trunc.fetch));
    expect(c2.structuredOutput).toBe(false);
    expect(c2.error).toBe("invalid_output");
  });
});

describe("FR-AI-7/8: Anthropic adapter", () => {
  it("FR-AI-8: forces a tool whose input_schema is the envelope; browser header only in browser mode", async () => {
    const { fetch, requests } = fixtureFetch(A.complete_ok as FixtureResponse);
    const r = await anthropic.complete(
      req({ cacheHint: true }),
      "sk-ant-test-0123456789abcdef",
      ctxWith(fetch),
    );
    const b = requests[0]?.body;
    expect(requests[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(requests[0]?.headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
    expect(at(b, "tools[0].input_schema")).toEqual(ENVELOPE_SCHEMA.schema);
    expect(at(b, "tool_choice")).toEqual({ type: "tool", name: "submit_result" });
    expect(at(b, "system[0].cache_control")).toEqual({ type: "ephemeral" });
    expect(r.json).toEqual({ answer: "pong" });
    expect(r.usage).toEqual({ inputTokens: 130, outputTokens: 12, cachedInputTokens: 100 });
    const proxy = fixtureFetch(A.complete_ok as FixtureResponse);
    await anthropic.complete(req(), "k", ctxWith(proxy.fetch, { mode: "proxy" }));
    expect(proxy.requests[0]?.headers["anthropic-dangerous-direct-browser-access"]).toBeUndefined();
  });

  it("FR-AI-8: plain text when no schema is requested", async () => {
    const { fetch } = fixtureFetch(A.complete_text as FixtureResponse);
    const { schema: _s, ...noSchema } = req();
    const r = await anthropic.complete(noSchema, "k", ctxWith(fetch));
    expect(r.text).toBe("Rooks slide in straight lines.");
    expect(r.json).toBeUndefined();
  });

  const cases: [string, AIErrorKind][] = [
    ["error_auth", "auth"],
    ["error_rate", "rate_limit"],
    ["error_overloaded", "server"],
    ["error_credit", "quota"],
    ["error_not_found", "model_not_found"],
    ["refusal", "blocked"],
  ];
  for (const [fx, kind] of cases)
    it(`FR-AI-7: ${fx} → ${kind}`, async () => {
      expect((await errorKind(anthropic, A[fx] as FixtureResponse)).kind).toBe(kind);
    });

  it("FR-AI-8: listModels reads data[].display_name", async () => {
    const { fetch } = fixtureFetch(A.list_ok as FixtureResponse);
    const m = await anthropic.listModels("k", ctxWith(fetch));
    expect(m).toEqual([
      {
        id: "claude-test-model",
        label: "Claude Test",
        structuredOutput: true,
        recommendedFor: [],
        live: true,
      },
    ]);
  });
});

describe("FR-AI-7/8: OpenAI, OpenRouter and OpenAI-compatible adapters", () => {
  it("FR-AI-8: OpenAI uses json_schema response_format and max_completion_tokens", async () => {
    const { fetch, requests } = fixtureFetch(O.complete_ok as FixtureResponse);
    const r = await openai.complete(req(), "sk-test-0123456789abcdefgh", ctxWith(fetch));
    const b = requests[0]?.body;
    expect(requests[0]?.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(requests[0]?.headers.authorization).toBe("Bearer sk-test-0123456789abcdefgh");
    expect(at(b, "messages[0]")).toEqual({ role: "system", content: "SYS" });
    expect(at(b, "max_completion_tokens")).toBe(500);
    expect(at(b, "response_format.type")).toBe("json_schema");
    expect(at(b, "response_format.json_schema.schema")).toEqual(ENVELOPE_SCHEMA.schema);
    expect(r.json).toEqual({ answer: "pong" });
    expect(r.usage).toEqual({ inputTokens: 40, outputTokens: 8, cachedInputTokens: 32 });
  });

  const cases: [string, AIErrorKind][] = [
    ["error_auth", "auth"],
    ["error_quota", "quota"],
    ["error_rate", "rate_limit"],
    ["error_model", "model_not_found"],
    ["refusal", "blocked"],
    ["content_filter", "blocked"],
  ];
  for (const [fx, kind] of cases)
    it(`FR-AI-7: OpenAI ${fx} → ${kind}`, async () => {
      expect((await errorKind(openai, O[fx] as FixtureResponse)).kind).toBe(kind);
    });

  it("FR-AI-8: OpenRouter lists models with live per-1M prices and structured-output support", async () => {
    const { fetch, requests } = fixtureFetch(O.list_openrouter as FixtureResponse);
    const [m] = await openrouter.listModels("k", ctxWith(fetch));
    expect(requests[0]?.url).toBe("https://openrouter.ai/api/v1/models");
    expect(m?.costPer1M?.in).toBeCloseTo(0.5);
    expect(m?.costPer1M?.out).toBeCloseTo(1.5);
    expect(m?.structuredOutput).toBe(true);
    expect(m?.contextWindow).toBe(128000);
  });

  it("FR-AI-8: OpenAI-compatible falls back from json_schema to json_object when rejected", async () => {
    const { fetch, requests } = fixtureFetch(
      O.error_response_format as FixtureResponse,
      O.complete_ok as FixtureResponse,
    );
    const r = await openaiCompatible.complete(
      req(),
      "",
      ctxWith(fetch, { baseUrl: "http://localhost:11434/v1/" }),
    );
    expect(r.json).toEqual({ answer: "pong" });
    expect(requests[0]?.url).toBe("http://localhost:11434/v1/chat/completions");
    expect(at(requests[0]?.body, "response_format.type")).toBe("json_schema");
    expect(at(requests[1]?.body, "response_format.type")).toBe("json_object");
    expect(requests[0]?.headers.authorization).toBeUndefined();
  });

  it("13: OpenAI-compatible allows only localhost in browser mode and needs the SSRF guard in proxy mode", async () => {
    const { fetch } = fixtureFetch(O.complete_ok as FixtureResponse);
    await expect(
      openaiCompatible.complete(
        req(),
        "k",
        ctxWith(fetch, { baseUrl: "https://api.example.com/v1" }),
      ),
    ).rejects.toMatchObject({ kind: "unsupported" });
    await expect(
      openaiCompatible.complete(
        req(),
        "k",
        ctxWith(fetch, { mode: "proxy", baseUrl: "https://api.example.com/v1" }),
      ),
    ).rejects.toMatchObject({ kind: "unsupported" });
    await expect(
      openaiCompatible.complete(
        req(),
        "k",
        ctxWith(fetch, {
          mode: "proxy",
          baseUrl: "http://api.example.com/v1",
          urlGuard: async () => undefined,
        }),
      ),
    ).rejects.toMatchObject({ kind: "unsupported" });
    const guarded: string[] = [];
    const r = await openaiCompatible.complete(
      req(),
      "k",
      ctxWith(fetch, {
        mode: "proxy",
        baseUrl: "https://api.example.com/v1",
        urlGuard: async (u) => void guarded.push(u),
      }),
    );
    expect(r.json).toEqual({ answer: "pong" });
    expect(guarded).toEqual(["https://api.example.com/v1/chat/completions"]);
  });
});

describe("FR-AI-8: model slots", () => {
  const main = { provider: "gemini" as const, model: "m", key: "k" };
  it("FR-AI-8: Fast falls back to Main; Decision is dropped in browser mode", () => {
    const d = { provider: "jev" as const, model: "jev-1.14.0", key: "j" };
    expect(resolveSlots({ main, mode: "browser", decision: d })).toEqual({
      main,
      fast: main,
      decision: null,
      mode: "browser",
    });
    expect(resolveSlots({ main, mode: "proxy", decision: d }).decision).toEqual(d);
  });
});
