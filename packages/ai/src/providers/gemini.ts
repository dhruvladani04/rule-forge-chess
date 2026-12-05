import { mergeWithCatalog } from "../catalog.js";
import { AIError, type AIErrorKind } from "../errors.js";
import { isRecord, parseJsonLoose, requestJson } from "../http.js";
import type {
  CallContext,
  CompleteRequest,
  CompleteResponse,
  LLMProvider,
  ModelInfo,
} from "../types.js";
import { runProbe } from "./probe.js";

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

const BLOCK_FINISH = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
]);

const modelPath = (model: string) => model.replace(/^models\//, "");

function errorDetails(body: unknown): Record<string, unknown>[] {
  const err = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  return Array.isArray(err?.details) ? err.details.filter(isRecord) : [];
}

/** QuotaFailure violation ids, e.g. "GenerateContentPaidTierInputTokensPerModelPerMinute". */
function quotaIds(body: unknown): string[] {
  return errorDetails(body)
    .filter((d) => String(d["@type"]).endsWith("QuotaFailure") && Array.isArray(d.violations))
    .flatMap((d) => (d.violations as unknown[]).filter(isRecord))
    .map((v) => String(v.quotaId ?? v.quotaMetric ?? ""));
}

/** RetryInfo.retryDelay ("12s", "0.5s") in ms: Gemini sends it in the body, not as a header. */
export function geminiRetryDelay(body: unknown): number | undefined {
  const info = errorDetails(body).find((d) => String(d["@type"]).endsWith("RetryInfo"));
  const m = typeof info?.retryDelay === "string" ? /^([\d.]+)s$/.exec(info.retryDelay) : null;
  return m ? Math.round(Number(m[1]) * 1000) : undefined;
}

/**
 * Gemini returns 400 INVALID_ARGUMENT for a bad key and 429 RESOURCE_EXHAUSTED for every limit, with
 * the message "You exceeded your current quota" even for per-minute limits (seen live 2026-12-05).
 * The structured QuotaFailure ids tell them apart: only per-day limits and billing are "quota".
 */
export function geminiRefine(status: number, body: unknown, text: string): AIErrorKind | undefined {
  const err = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  const code = typeof err?.status === "string" ? err.status : String(err?.code ?? "");
  if (/API_KEY_INVALID|API key not valid|API_KEY_/.test(text)) return "auth";
  if (code === "quota_exceeded" || code === "payment_required") return "quota";
  if (status === 429) {
    const ids = quotaIds(body);
    if (ids.some((id) => /PerDay/i.test(id))) return "quota";
    if (ids.length > 0 || geminiRetryDelay(body) !== undefined) return "rate_limit";
    // No structured details: only explicit billing or prepaid-credit messages mean quota.
    return /billing account|spend(ing)? (limit|cap)|prepa(id|yment) credits?|credits? (are )?(depleted|exhausted)/i.test(
      text,
    )
      ? "quota"
      : "rate_limit";
  }
  if (status === 400 && /^(safety|prohibited_content|blocklist|content_blocked)$/.test(code))
    return "blocked";
  return undefined;
}

function headers(key: string): Record<string, string> {
  // Key in a header, never in the URL, so it cannot leak through logs of URLs (13).
  return { "content-type": "application/json", "x-goog-api-key": key };
}

async function complete(
  req: CompleteRequest,
  key: string,
  ctx: CallContext,
): Promise<CompleteResponse> {
  const generationConfig: Record<string, unknown> = { maxOutputTokens: req.maxTokens };
  if (req.temperature !== undefined) generationConfig.temperature = req.temperature;
  if (req.schema) {
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseJsonSchema = req.schema.schema;
  }
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    generationConfig,
  };
  const res = await requestJson(ctx, {
    provider: "gemini",
    method: "POST",
    url: `${GEMINI_BASE}/models/${encodeURIComponent(modelPath(req.model))}:generateContent`,
    headers: headers(key),
    body,
    secrets: [key],
    refine: geminiRefine,
    retryAfter: geminiRetryDelay,
  });
  return parseResponse(res, req);
}

export function parseResponse(res: unknown, req: CompleteRequest): CompleteResponse {
  if (!isRecord(res)) throw new AIError("invalid_output", "gemini", { detail: "not an object" });
  const fb = isRecord(res.promptFeedback) ? res.promptFeedback : undefined;
  if (fb && typeof fb.blockReason === "string")
    throw new AIError("blocked", "gemini", { detail: fb.blockReason });
  const cand = Array.isArray(res.candidates) ? res.candidates[0] : undefined;
  const finish = isRecord(cand) && typeof cand.finishReason === "string" ? cand.finishReason : "";
  if (BLOCK_FINISH.has(finish)) throw new AIError("blocked", "gemini", { detail: finish });
  const parts =
    isRecord(cand) && isRecord(cand.content) && Array.isArray(cand.content.parts)
      ? cand.content.parts
      : [];
  // Thought parts (when a model returns them) are not the answer.
  const text = parts
    .filter((p): p is Record<string, unknown> => isRecord(p) && p.thought !== true)
    .map((p) => (typeof p.text === "string" ? p.text : ""))
    .join("");
  const um = isRecord(res.usageMetadata) ? res.usageMetadata : {};
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const usage = {
    inputTokens: num(um.promptTokenCount),
    // Thinking tokens are billed as output.
    outputTokens: num(um.candidatesTokenCount) + num(um.thoughtsTokenCount),
    ...(um.cachedContentTokenCount ? { cachedInputTokens: num(um.cachedContentTokenCount) } : {}),
  };
  const model = typeof res.modelVersion === "string" ? res.modelVersion : req.model;
  const out: CompleteResponse = { text, usage, model, finishReason: finish };
  if (req.schema) {
    const json = parseJsonLoose(text);
    if (json === undefined)
      throw new AIError("invalid_output", "gemini", {
        detail: finish === "MAX_TOKENS" ? "output truncated (MAX_TOKENS)" : "no JSON in output",
      });
    out.json = json;
  }
  return out;
}

async function listModels(key: string, ctx: CallContext): Promise<ModelInfo[]> {
  const live: { id: string; label?: string; contextWindow?: number }[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 5; page++) {
    const q = `pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const res = await requestJson(ctx, {
      provider: "gemini",
      method: "GET",
      url: `${GEMINI_BASE}/models?${q}`,
      headers: headers(key),
      secrets: [key],
      refine: geminiRefine,
    });
    if (!isRecord(res)) break;
    for (const m of Array.isArray(res.models) ? res.models : []) {
      if (!isRecord(m) || typeof m.name !== "string") continue;
      const methods = Array.isArray(m.supportedGenerationMethods)
        ? m.supportedGenerationMethods
        : [];
      if (!methods.includes("generateContent")) continue;
      live.push({
        id: modelPath(m.name),
        ...(typeof m.displayName === "string" ? { label: m.displayName } : {}),
        ...(typeof m.inputTokenLimit === "number" ? { contextWindow: m.inputTokenLimit } : {}),
      });
    }
    pageToken = typeof res.nextPageToken === "string" ? res.nextPageToken : undefined;
    if (!pageToken) break;
  }
  return mergeWithCatalog("gemini", live);
}

export const gemini: LLMProvider = {
  id: "gemini",
  listModels,
  complete,
  probe: (model, key, ctx) => runProbe(complete, model, key, ctx),
};
