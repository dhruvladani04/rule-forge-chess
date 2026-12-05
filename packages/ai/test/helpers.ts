import { readFileSync } from "node:fs";
import {
  getAtPath,
  type CallContext,
  type CompleteRequest,
  type CompleteResponse,
  type LLMProvider,
} from "../src/index.js";

/** Read a nested value from a recorded request body (no `any` in tests). */
export const at = (v: unknown, path: string): unknown => getAtPath(v, path);

export interface FixtureResponse {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

export function loadFixtures(name: string): Record<string, FixtureResponse> {
  const raw = JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as Record<string, unknown>;
  const { source: _s, ...rest } = raw;
  return rest as Record<string, FixtureResponse>;
}

export interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

/** A fetch that replays fixture responses in order and records each request. */
export function fixtureFetch(...responses: FixtureResponse[]) {
  const requests: Recorded[] = [];
  let i = 0;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    requests.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
    });
    const r = responses[Math.min(i++, responses.length - 1)];
    if (!r) throw new TypeError("fetch failed");
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json", ...r.headers },
    });
  }) as typeof fetch;
  return { fetch: f, requests };
}

export function ctxWith(
  fetch: typeof globalThis.fetch,
  extra: Partial<CallContext> = {},
): CallContext {
  return { fetch, mode: "browser", retries: 0, sleep: async () => undefined, ...extra };
}

export type Step = (req: CompleteRequest) => Partial<CompleteResponse> | Error;

/** A scripted LLM provider for pipeline tests: one step per call, in order. */
export function fakeProvider(steps: Step[], id: LLMProvider["id"] = "gemini") {
  const seen: CompleteRequest[] = [];
  let i = 0;
  const provider: LLMProvider = {
    id,
    async listModels() {
      return [];
    },
    async complete(req) {
      seen.push(req);
      const step = steps[Math.min(i++, steps.length - 1)];
      if (!step) throw new Error("no step");
      const out = step(req);
      if (out instanceof Error) throw out;
      return {
        text: JSON.stringify(out.json ?? ""),
        usage: { inputTokens: 1000, outputTokens: 200 },
        model: req.model,
        ...out,
      };
    },
    async probe() {
      return { structuredOutput: true, jsonMode: true, latencyMs: 1 };
    },
  };
  return { provider, seen, calls: () => i };
}

/** Step helpers. */
export const ok =
  (spec: unknown, extra: Record<string, unknown> = {}): Step =>
  () => ({
    json: { status: "ok", summary: "Done.", assumptions: [], spec, ...extra },
  });
export const classify =
  (intent: string, needs_clarification = false, complexity = 1): Step =>
  () => ({ json: { intent, needs_clarification, complexity } });
