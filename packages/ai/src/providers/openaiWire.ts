import { mergeWithCatalog } from "../catalog.js";
import { AIError, type AIErrorKind } from "../errors.js";
import { isRecord, parseJsonLoose, requestJson } from "../http.js";
import type {
  CallContext,
  CompleteRequest,
  CompleteResponse,
  ModelInfo,
  Price,
  ProviderId,
} from "../types.js";

/** Structured-output strategies, strongest first (openai_compatible falls back down this list). */
export type JsonStrategy = "json_schema" | "json_object" | "none";

export interface WireOptions {
  provider: ProviderId;
  baseUrl: string;
  /** OpenAI's newer models want max_completion_tokens; most compatible servers want max_tokens. */
  maxTokensField: "max_completion_tokens" | "max_tokens";
  extraHeaders?: Record<string, string>;
}

function refine(status: number, body: unknown, text: string): AIErrorKind | undefined {
  const err = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  const code = String(err?.code ?? err?.type ?? "");
  if (code === "insufficient_quota" || /insufficient_quota|billing/i.test(text)) return "quota";
  if (code === "invalid_api_key") return "auth";
  if (code === "model_not_found") return "model_not_found";
  if (status === 400 && /content_filter|content policy/i.test(text)) return "blocked";
  return undefined;
}

export function chatBody(req: CompleteRequest, o: WireOptions, strategy: JsonStrategy) {
  const body: Record<string, unknown> = {
    model: req.model,
    messages: [{ role: "system", content: req.system }, ...req.messages],
    [o.maxTokensField]: req.maxTokens,
  };
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.schema && strategy === "json_schema")
    body.response_format = {
      type: "json_schema",
      json_schema: { name: req.schema.name, schema: req.schema.schema, strict: false },
    };
  else if (req.schema && strategy === "json_object") body.response_format = { type: "json_object" };
  return body;
}

export async function chatComplete(
  req: CompleteRequest,
  key: string,
  ctx: CallContext,
  o: WireOptions,
  strategy: JsonStrategy = "json_schema",
): Promise<CompleteResponse> {
  const res = await requestJson(ctx, {
    provider: o.provider,
    method: "POST",
    url: `${o.baseUrl}/chat/completions`,
    headers: {
      "content-type": "application/json",
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...o.extraHeaders,
    },
    body: chatBody(req, o, strategy),
    secrets: [key],
    refine,
  });
  if (!isRecord(res)) throw new AIError("invalid_output", o.provider, { detail: "not an object" });
  const choice = Array.isArray(res.choices) ? res.choices[0] : undefined;
  const msg = isRecord(choice) && isRecord(choice.message) ? choice.message : {};
  const finish =
    isRecord(choice) && typeof choice.finish_reason === "string" ? choice.finish_reason : "";
  if (typeof msg.refusal === "string" && msg.refusal)
    throw new AIError("blocked", o.provider, { detail: msg.refusal });
  if (finish === "content_filter") throw new AIError("blocked", o.provider, { detail: finish });
  const text = typeof msg.content === "string" ? msg.content : "";
  const u = isRecord(res.usage) ? res.usage : {};
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const details = isRecord(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
  const out: CompleteResponse = {
    text,
    usage: {
      inputTokens: num(u.prompt_tokens),
      outputTokens: num(u.completion_tokens),
      ...(details.cached_tokens ? { cachedInputTokens: num(details.cached_tokens) } : {}),
    },
    model: typeof res.model === "string" ? res.model : req.model,
    finishReason: finish,
  };
  if (req.schema) {
    const json = parseJsonLoose(text);
    if (json === undefined)
      throw new AIError("invalid_output", o.provider, {
        detail: finish === "length" ? "output truncated" : "no JSON in output",
      });
    out.json = json;
  }
  return out;
}

/** GET {base}/models. OpenRouter adds pricing (USD per token, as strings) and context_length. */
export async function listChatModels(
  key: string,
  ctx: CallContext,
  o: WireOptions,
): Promise<ModelInfo[]> {
  const res = await requestJson(ctx, {
    provider: o.provider,
    method: "GET",
    url: `${o.baseUrl}/models`,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...o.extraHeaders },
    secrets: [key],
    refine,
  });
  const data = isRecord(res) && Array.isArray(res.data) ? res.data : [];
  const live = data.filter(isRecord).flatMap((m) => {
    if (typeof m.id !== "string") return [];
    const p = isRecord(m.pricing) ? m.pricing : undefined;
    const perM = (v: unknown) => (typeof v === "string" || typeof v === "number" ? Number(v) : NaN);
    const price: Price | undefined =
      p && Number.isFinite(perM(p.prompt)) && Number.isFinite(perM(p.completion))
        ? { in: perM(p.prompt) * 1e6, out: perM(p.completion) * 1e6 }
        : undefined;
    const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : undefined;
    return [
      {
        id: m.id,
        ...(typeof m.name === "string" ? { label: m.name } : {}),
        ...(typeof m.context_length === "number" ? { contextWindow: m.context_length } : {}),
        ...(price ? { price } : {}),
        ...(params
          ? {
              structured:
                params.includes("structured_outputs") || params.includes("response_format"),
            }
          : {}),
      },
    ];
  });
  return mergeWithCatalog(o.provider, live);
}
