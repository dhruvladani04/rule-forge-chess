import { AIError, classifyHttp, scrub, type AIErrorKind } from "./errors.js";
import type { CallContext, DecisionProviderId, ProviderId } from "./types.js";

export interface HttpRequest {
  provider: ProviderId | DecisionProviderId;
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body?: unknown;
  /** Keys used in this request; scrubbed from any error text. */
  secrets: readonly string[];
  /** Adapter hook to refine the error kind from the parsed error body. */
  refine?: (status: number, body: unknown, text: string) => AIErrorKind | undefined;
  /** Adapter hook for a retry delay carried in the error body (Gemini RetryInfo). */
  retryAfter?: (body: unknown) => number | undefined;
}

const DEFAULT_TIMEOUT_MS = 90_000;

function retryAfterMs(h: Headers): number | undefined {
  const v = h.get("retry-after");
  if (!v) return undefined;
  const s = Number(v);
  return Number.isFinite(s) ? Math.max(0, s * 1000) : undefined;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** One HTTP call with timeout, error normalisation and a small retry for rate limits and 5xx. */
export async function requestJson(ctx: CallContext, req: HttpRequest): Promise<unknown> {
  const retries = ctx.retries ?? 1;
  const sleep = ctx.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt++) {
    try {
      return await once(ctx, req);
    } catch (e) {
      const retryable =
        e instanceof AIError &&
        (e.kind === "rate_limit" || e.kind === "server" || e.kind === "timeout");
      if (!retryable || attempt >= retries || ctx.signal?.aborted) throw e;
      // A delay the server asked for is honoured up to a minute; our own backoff caps at 20 s.
      const wait =
        e.retryAfterMs !== undefined
          ? Math.min(e.retryAfterMs, 60_000)
          : Math.min(1000 * 2 ** attempt, 20_000);
      await sleep(wait);
    }
  }
}

async function once(ctx: CallContext, req: HttpRequest): Promise<unknown> {
  if (ctx.mode === "proxy" && ctx.urlGuard) await ctx.urlGuard(req.url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ctx.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let res: Response;
  try {
    if (ctx.signal?.aborted) throw new AIError("timeout", req.provider, { detail: "aborted" });
    const init: RequestInit = {
      method: req.method,
      headers: req.headers,
      signal: controller.signal,
      // Proxy mode never follows redirects (SSRF, 13).
      redirect: ctx.mode === "proxy" ? "error" : "follow",
    };
    if (req.body !== undefined) init.body = JSON.stringify(req.body);
    res = await ctx.fetch(req.url, init);
  } catch (e) {
    if (e instanceof AIError) throw e;
    const aborted = controller.signal.aborted;
    throw new AIError(aborted ? "timeout" : "network", req.provider, {
      detail: scrub(e instanceof Error ? e.message : String(e), req.secrets),
    });
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    const kind = req.refine?.(res.status, body, text) ?? classifyHttp(res.status, text);
    const ra = retryAfterMs(res.headers) ?? req.retryAfter?.(body);
    throw new AIError(kind, req.provider, {
      status: res.status,
      ...(ra !== undefined ? { retryAfterMs: ra } : {}),
      detail: scrub(errorMessage(body) ?? text, req.secrets),
    });
  }
  if (body === undefined)
    throw new AIError("invalid_output", req.provider, { detail: "empty or non-JSON response" });
  return body;
}

/** Pull a human message out of the common error shapes ({error:{message}}, {detail}, {message}). */
export function errorMessage(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const e = body.error;
  if (isRecord(e) && typeof e.message === "string") return e.message;
  if (typeof e === "string") return e;
  if (typeof body.detail === "string") return body.detail;
  if (Array.isArray(body.detail)) return JSON.stringify(body.detail).slice(0, 500);
  if (typeof body.message === "string") return body.message;
  return undefined;
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Parse model JSON: plain, fenced in ```json, or the first {...} block in prose. */
export function parseJsonLoose(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    /* fall through */
  }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* fall through */
    }
  }
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(t.slice(start, end + 1));
    } catch {
      /* fall through */
    }
  }
  return undefined;
}

export const now = (ctx: CallContext) => (ctx.now ? ctx.now() : Date.now());
