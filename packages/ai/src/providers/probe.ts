import { PROBE_SCHEMA } from "../envelope.js";
import { AIError } from "../errors.js";
import { now } from "../http.js";
import type { CallContext, Capabilities, CompleteRequest, CompleteResponse } from "../types.js";

type Complete = (req: CompleteRequest, key: string, ctx: CallContext) => Promise<CompleteResponse>;

/**
 * Tiny structured-output test run when a model is selected (06). Auth/quota/model errors are
 * rethrown so the UI can say what is wrong with the key; anything else becomes a failed capability.
 */
export async function runProbe(
  complete: Complete,
  model: string,
  key: string,
  ctx: CallContext,
): Promise<Capabilities> {
  const t0 = now(ctx);
  const req: CompleteRequest = {
    model,
    system: "You are a connectivity test. Reply only with the requested JSON.",
    messages: [{ role: "user", content: 'Return {"answer":"pong"}.' }],
    schema: PROBE_SCHEMA,
    maxTokens: 1024,
  };
  try {
    const r = await complete(req, key, ctx);
    const ok =
      typeof r.json === "object" &&
      r.json !== null &&
      (r.json as Record<string, unknown>).answer === "pong";
    return { structuredOutput: ok, jsonMode: r.json !== undefined, latencyMs: now(ctx) - t0 };
  } catch (e) {
    if (e instanceof AIError && ["auth", "quota", "model_not_found"].includes(e.kind)) throw e;
    return {
      structuredOutput: false,
      jsonMode: false,
      latencyMs: now(ctx) - t0,
      error: e instanceof AIError ? e.kind : "unknown",
    };
  }
}
