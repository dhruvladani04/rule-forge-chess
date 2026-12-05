import { AIError, type AIErrorKind } from "../errors.js";
import { isRecord, requestJson } from "../http.js";
import { geminiRefine, geminiRetryDelay } from "../providers/gemini.js";
import type { CallContext, DecisionProviderId, Usage } from "../types.js";
import {
  QUESTION_KEY_RE,
  type DecisionAnswer,
  type DecisionProvider,
  type DecisionQuestion,
  type DecisionRequest,
  type DecisionResponse,
} from "./types.js";

/**
 * Jev (TypeSafe) and Gemini Decision 1 share the "System One" shape; they differ in the URL, auth
 * header, the context field name (state vs input), noul criteria keys and usage fields.
 */
interface Dialect {
  id: DecisionProviderId;
  url: string;
  headers: (key: string) => Record<string, string>;
  contextField: "state" | "input";
  noulCriteria: (c: { yes: string; no: string }) => Record<string, string>;
  maxScoreLevels: number;
  usage: (u: Record<string, unknown>) => Usage;
  refine?: (status: number, body: unknown, text: string) => AIErrorKind | undefined;
  retryAfter?: (body: unknown) => number | undefined;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function toWire(q: DecisionQuestion, d: Dialect): Record<string, unknown> {
  if (q.type === "noul")
    return {
      type: "noul",
      instructions: q.instructions,
      ...(q.criteria ? { criteria: d.noulCriteria(q.criteria) } : {}),
    };
  if (q.type === "score") {
    if (q.criteria.length < 2 || q.criteria.length > d.maxScoreLevels)
      throw new AIError("bad_request", d.id, { detail: "score needs 2..10 levels" });
    return { type: "score", instructions: q.instructions, criteria: q.criteria };
  }
  const keys = Object.keys(q.criteria);
  if (keys.length < 2 || keys.length > 255)
    throw new AIError("bad_request", d.id, { detail: "choice needs 2..255 options" });
  return { type: "choice", instructions: q.instructions, criteria: q.criteria };
}

function probs(v: unknown): Record<string, number> {
  if (!isRecord(v)) return {};
  return Object.fromEntries(Object.entries(v).map(([k, p]) => [k, num(p)]));
}

/** Normalise one answer to {label, probabilities, confidence} (06 adapter rules). */
export function normaliseAnswer(a: unknown, q: DecisionQuestion): DecisionAnswer | undefined {
  if (!isRecord(a)) return undefined;
  if (q.type === "noul") {
    const yes = Math.min(1, Math.max(0, num(a.noul)));
    return {
      type: "noul",
      label: yes >= 0.5 ? "yes" : "no",
      probabilities: { yes, no: 1 - yes },
      confidence: typeof a.confidence === "number" ? a.confidence : Math.max(yes, 1 - yes),
      yes,
    };
  }
  if (q.type === "choice") {
    if (typeof a.choice !== "string") return undefined;
    return {
      type: "choice",
      label: a.choice,
      probabilities: probs(a.probabilities),
      confidence: num(a.confidence),
    };
  }
  const score = num(a.score);
  return {
    type: "score",
    label: String(Math.round(score)),
    probabilities: probs(a.probabilities),
    confidence: num(a.confidence),
    score,
  };
}

export function systemOne(d: Dialect): DecisionProvider {
  return {
    id: d.id,
    async decide(req: DecisionRequest, key: string, ctx: CallContext): Promise<DecisionResponse> {
      // Decision APIs do not document browser (CORS) use, so they run server-proxy only (06, 13).
      if (ctx.mode !== "proxy")
        throw new AIError("unsupported", d.id, { detail: "decision models are server-only" });
      const questions: Record<string, unknown> = {};
      for (const [k, q] of Object.entries(req.questions)) {
        if (!QUESTION_KEY_RE.test(k))
          throw new AIError("bad_request", d.id, { detail: `bad question key ${k}` });
        questions[k] = toWire(q, d);
      }
      const res = await requestJson(ctx, {
        provider: d.id,
        method: "POST",
        url: d.url,
        headers: d.headers(key),
        body: { model: req.model, [d.contextField]: req.input, questions },
        secrets: [key],
        ...(d.refine ? { refine: d.refine } : {}),
        ...(d.retryAfter ? { retryAfter: d.retryAfter } : {}),
      });
      if (!isRecord(res) || !isRecord(res.answers))
        throw new AIError("invalid_output", d.id, { detail: "no answers" });
      const answers: Record<string, DecisionAnswer> = {};
      for (const [k, q] of Object.entries(req.questions)) {
        const a = normaliseAnswer(res.answers[k], q);
        if (a) answers[k] = a;
      }
      return {
        answers,
        model: typeof res.model === "string" ? res.model : req.model,
        usage: d.usage(isRecord(res.usage) ? res.usage : {}),
      };
    },
  };
}

export const jev = systemOne({
  id: "jev",
  url: "https://api.typesafe.ai/v1/systemone",
  headers: (key) => ({ "content-type": "application/json", authorization: `Bearer ${key}` }),
  contextField: "state",
  noulCriteria: (c) => ({ true: c.yes, false: c.no }),
  maxScoreLevels: 10,
  usage: (u) => ({ inputTokens: num(u.input_tokens), outputTokens: num(u.output_tokens) }),
  refine: (status) => (status === 529 ? "server" : status === 422 ? "bad_request" : undefined),
});

export const geminiDecision = systemOne({
  id: "gemini_decision",
  url: "https://generativelanguage.googleapis.com/v1beta/decisions",
  headers: (key) => ({ "content-type": "application/json", "x-goog-api-key": key }),
  contextField: "input",
  noulCriteria: (c) => ({ true_description: c.yes, false_description: c.no }),
  maxScoreLevels: 255,
  usage: (u) => ({
    inputTokens: num(u.total_input_tokens),
    outputTokens: num(u.total_output_tokens),
  }),
  refine: (status, body, text) => {
    const code = isRecord(body) && isRecord(body.error) ? String(body.error.code ?? "") : "";
    if (/^(safety|prohibited_content|blocklist|image_safety|content_blocked)$/.test(code))
      return "blocked";
    // Same API family and error body as generateContent (QuotaFailure / RetryInfo details).
    return geminiRefine(status, body, text);
  },
  retryAfter: geminiRetryDelay,
});
