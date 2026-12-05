import { AIError } from "../errors.js";
import type { CallContext, CompleteRequest, CompleteResponse, LLMProvider } from "../types.js";
import { chatComplete, listChatModels, type JsonStrategy, type WireOptions } from "./openaiWire.js";
import { runProbe } from "./probe.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * Custom OpenAI-compatible endpoint (Ollama, LM Studio, vLLM, Groq, …). Browser mode: localhost
 * only. Proxy mode: requires the server's SSRF guard (ctx.urlGuard), so it fails closed (13).
 */
export function endpoint(ctx: CallContext): string {
  if (!ctx.baseUrl)
    throw new AIError("unsupported", "openai_compatible", { detail: "no base URL" });
  let url: URL;
  try {
    url = new URL(ctx.baseUrl);
  } catch {
    throw new AIError("bad_request", "openai_compatible", { detail: "invalid base URL" });
  }
  if (url.username || url.password)
    throw new AIError("bad_request", "openai_compatible", { detail: "credentials in URL" });
  if (ctx.mode === "browser") {
    if (!LOCAL_HOSTS.has(url.hostname))
      throw new AIError("unsupported", "openai_compatible", {
        detail: "browser mode allows only localhost endpoints",
      });
  } else {
    if (url.protocol !== "https:")
      throw new AIError("unsupported", "openai_compatible", { detail: "proxy mode needs https" });
    if (!ctx.urlGuard)
      throw new AIError("unsupported", "openai_compatible", { detail: "no SSRF guard configured" });
  }
  return url.toString().replace(/\/+$/, "");
}

const opts = (ctx: CallContext): WireOptions => ({
  provider: "openai_compatible",
  baseUrl: endpoint(ctx),
  maxTokensField: "max_tokens",
});

const STRATEGIES: JsonStrategy[] = ["json_schema", "json_object", "none"];

/** Try the strongest JSON strategy the server accepts; fall back when it rejects response_format. */
async function complete(
  req: CompleteRequest,
  key: string,
  ctx: CallContext,
): Promise<CompleteResponse> {
  const o = opts(ctx);
  let last: unknown;
  for (const s of req.schema ? STRATEGIES : (["none"] as const)) {
    try {
      return await chatComplete(req, key, ctx, o, s);
    } catch (e) {
      last = e;
      const fallback =
        e instanceof AIError &&
        (e.kind === "bad_request" || (e.kind === "invalid_output" && s !== "none"));
      if (!fallback) throw e;
    }
  }
  throw last;
}

export const openaiCompatible: LLMProvider = {
  id: "openai_compatible",
  listModels: (key, ctx) => listChatModels(key, ctx, opts(ctx)),
  complete,
  probe: (model, key, ctx) => runProbe(complete, model, key, ctx),
};
