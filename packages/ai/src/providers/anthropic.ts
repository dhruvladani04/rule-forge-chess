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

export const ANTHROPIC_BASE = "https://api.anthropic.com/v1";
const TOOL = "submit_result";

function refine(_status: number, body: unknown): AIErrorKind | undefined {
  const t = isRecord(body) && isRecord(body.error) ? String(body.error.type ?? "") : "";
  const map: Record<string, AIErrorKind> = {
    authentication_error: "auth",
    permission_error: "auth",
    not_found_error: "model_not_found",
    rate_limit_error: "rate_limit",
    overloaded_error: "server",
    api_error: "server",
    billing_error: "quota",
    request_too_large: "bad_request",
    invalid_request_error: "bad_request",
  };
  if (t === "invalid_request_error" && /credit balance|billing/i.test(JSON.stringify(body)))
    return "quota";
  return map[t];
}

function headers(key: string, ctx: CallContext): Record<string, string> {
  return {
    "content-type": "application/json",
    "x-api-key": key,
    "anthropic-version": "2023-06-01",
    // Browser-direct BYOK (06): Anthropic requires an explicit opt-in header for CORS.
    ...(ctx.mode === "browser" ? { "anthropic-dangerous-direct-browser-access": "true" } : {}),
  };
}

async function complete(
  req: CompleteRequest,
  key: string,
  ctx: CallContext,
): Promise<CompleteResponse> {
  const system = [
    {
      type: "text",
      text: req.system,
      ...(req.cacheHint ? { cache_control: { type: "ephemeral" } } : {}),
    },
  ];
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens,
    system,
    messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
  };
  if (req.temperature !== undefined) body.temperature = req.temperature;
  // Structured output via a forced tool whose input schema is our envelope (06).
  if (req.schema) {
    body.tools = [
      { name: TOOL, description: "Submit the result.", input_schema: req.schema.schema },
    ];
    body.tool_choice = { type: "tool", name: TOOL };
  }
  const res = await requestJson(ctx, {
    provider: "anthropic",
    method: "POST",
    url: `${ANTHROPIC_BASE}/messages`,
    headers: headers(key, ctx),
    body,
    secrets: [key],
    refine,
  });
  if (!isRecord(res)) throw new AIError("invalid_output", "anthropic", { detail: "not an object" });
  const stop = typeof res.stop_reason === "string" ? res.stop_reason : "";
  if (stop === "refusal") throw new AIError("blocked", "anthropic", { detail: stop });
  const blocks = Array.isArray(res.content) ? res.content.filter(isRecord) : [];
  const tool = blocks.find((b) => b.type === "tool_use" && b.name === TOOL);
  const text = blocks
    .filter((b) => b.type === "text")
    .map((b) => (typeof b.text === "string" ? b.text : ""))
    .join("");
  const u = isRecord(res.usage) ? res.usage : {};
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const cacheRead = num(u.cache_read_input_tokens);
  const out: CompleteResponse = {
    text: tool ? JSON.stringify(tool.input) : text,
    usage: {
      // Anthropic reports cached and cache-write tokens separately from input_tokens.
      inputTokens: num(u.input_tokens) + cacheRead + num(u.cache_creation_input_tokens),
      outputTokens: num(u.output_tokens),
      ...(cacheRead ? { cachedInputTokens: cacheRead } : {}),
    },
    model: typeof res.model === "string" ? res.model : req.model,
    finishReason: stop,
  };
  if (req.schema) {
    const json = tool ? tool.input : parseJsonLoose(text);
    if (json === undefined || json === null)
      throw new AIError("invalid_output", "anthropic", {
        detail: stop === "max_tokens" ? "output truncated" : "no tool call in output",
      });
    out.json = json;
  }
  return out;
}

async function listModels(key: string, ctx: CallContext): Promise<ModelInfo[]> {
  const res = await requestJson(ctx, {
    provider: "anthropic",
    method: "GET",
    url: `${ANTHROPIC_BASE}/models?limit=1000`,
    headers: headers(key, ctx),
    secrets: [key],
    refine,
  });
  const data = isRecord(res) && Array.isArray(res.data) ? res.data.filter(isRecord) : [];
  return mergeWithCatalog(
    "anthropic",
    data.flatMap((m) =>
      typeof m.id === "string"
        ? [
            {
              id: m.id,
              ...(typeof m.display_name === "string" ? { label: m.display_name } : {}),
              structured: true,
            },
          ]
        : [],
    ),
  );
}

export const anthropic: LLMProvider = {
  id: "anthropic",
  listModels,
  complete,
  probe: (model, key, ctx) => runProbe(complete, model, key, ctx),
};
