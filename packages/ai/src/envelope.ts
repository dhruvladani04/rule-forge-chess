import { z } from "zod";
import { parseJsonLoose } from "./http.js";
import type { JsonSchemaSpec } from "./types.js";

/**
 * Provider-level output contracts (06 §As built in M4 #1). These are small on purpose: providers'
 * structured-output modes accept only a JSON Schema subset. Open-ended objects (the RuleSpec, merge
 * patches, extension parameters) travel as JSON *strings*: Gemini's constrained decoding emits `{}`
 * for an object schema without declared properties, and degenerates with `additionalProperties`
 * (measured live 2026-12-05). The string is parsed here and validated by Zod + engine + L2.
 */

export const MAX_QUESTIONS = 3;

export interface Question {
  id: string;
  q: string;
  options: string[];
  default: string;
}

export const ExtensionProposal = z.object({
  name: z.string().min(1).max(80),
  /** "name: meaning" strings (structured output), or an object from providers that allow one. */
  parameters: z
    .union([z.array(z.string().max(300)).max(10), z.record(z.string(), z.unknown())])
    .default([]),
  semantics: z.string().min(1).max(2000),
  examples: z.array(z.string().max(500)).max(5).default([]),
});
export type ExtensionProposal = z.infer<typeof ExtensionProposal>;

const EnvelopeRaw = z.object({
  status: z.enum(["ok", "clarify", "reject", "extension"]),
  summary: z.string().max(4000).optional(),
  assumptions: z.array(z.unknown()).optional(),
  questions: z.array(z.unknown()).optional(),
  spec: z.unknown().optional(),
  spec_json: z.string().optional(),
  reason: z.string().max(2000).optional(),
  extension: z.unknown().optional(),
});

export interface Envelope {
  status: "ok" | "clarify" | "reject" | "extension";
  summary: string;
  assumptions: string[];
  questions: Question[];
  spec: unknown;
  /** Set when `spec_json` was present but is not valid JSON (becomes a repair finding). */
  specError?: string;
  reason?: string;
  extension?: ExtensionProposal;
}

/** Parse a JSON string field from a model: plain JSON, or JSON wrapped in fences or prose. */
export function parseJsonField(
  text: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    const loose = parseJsonLoose(text);
    if (loose !== undefined) return { ok: true, value: loose };
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "invalid JSON" };
  }
}

const str = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

/** Keep only well-formed questions: 2-4 options, a default that is one of them, ≤ 3 in total. */
export function sanitizeQuestions(raw: readonly unknown[]): Question[] {
  const out: Question[] = [];
  for (const r of raw) {
    if (typeof r !== "object" || r === null) continue;
    const o = r as Record<string, unknown>;
    const q = str(o.q ?? o.question, 300);
    const options = Array.isArray(o.options)
      ? [...new Set(o.options.map((x) => str(x, 120)).filter((x): x is string => !!x))].slice(0, 4)
      : [];
    if (!q || options.length < 2) continue;
    const d = str(o.default, 120);
    const id = str(o.id, 64)?.replace(/[^A-Za-z0-9_-]/g, "_") ?? `q${out.length + 1}`;
    out.push({ id, q, options, default: d && options.includes(d) ? d : (options[0] as string) });
    if (out.length === MAX_QUESTIONS) break;
  }
  return out;
}

/** Parse a model's envelope leniently; returns null when it is not an envelope at all. */
export function parseEnvelope(json: unknown): Envelope | null {
  const r = EnvelopeRaw.safeParse(json);
  if (!r.success) return null;
  const e = r.data;
  const ext = ExtensionProposal.safeParse(e.extension);
  let spec = e.spec;
  let specError: string | undefined;
  if (spec === undefined && e.spec_json?.trim()) {
    const p = parseJsonField(e.spec_json);
    if (p.ok) spec = p.value;
    else specError = `spec_json is not valid JSON: ${p.error}`;
  }
  return {
    status: e.status,
    summary: e.summary?.trim() ?? "",
    assumptions: (e.assumptions ?? [])
      .map((a) => str(a, 500))
      .filter((a): a is string => !!a)
      .slice(0, 20),
    questions: sanitizeQuestions(e.questions ?? []),
    spec,
    ...(specError ? { specError } : {}),
    ...(e.reason ? { reason: e.reason.slice(0, 1000) } : {}),
    ...(ext.success ? { extension: ext.data } : {}),
  };
}

const s = (description: string) => ({ type: "string", description });

export const ENVELOPE_SCHEMA: JsonSchemaSpec = {
  name: "rule_result",
  schema: {
    type: "object",
    properties: {
      status: {
        type: "string",
        enum: ["ok", "clarify", "reject", "extension"],
        description: "ok = spec ready; clarify = need answers; reject = not a chess-rule request",
      },
      summary: s("1-3 plain sentences describing the variant or the change"),
      assumptions: {
        type: "array",
        items: { type: "string" },
        description: "Every decision you made alone",
      },
      questions: {
        type: "array",
        maxItems: MAX_QUESTIONS,
        items: {
          type: "object",
          properties: {
            id: s("short key"),
            q: s("the question"),
            options: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
            default: s("one of the options"),
          },
          required: ["id", "q", "options", "default"],
        },
      },
      spec_json: s(
        "The complete RuleSpec as one JSON string (status ok or extension); empty string otherwise",
      ),
      reason: s("Why the request was rejected"),
      extension: {
        type: "object",
        properties: {
          name: s("name of the missing primitive"),
          parameters: {
            type: "array",
            items: { type: "string" },
            description: "Each parameter as 'name: meaning'",
          },
          semantics: s("what it would do"),
          examples: { type: "array", items: { type: "string" } },
        },
        required: ["name", "semantics"],
      },
    },
    required: ["status", "summary"],
  },
};

export const INTENTS = ["new_variant", "edit", "what_if_mod", "explain", "off_topic"] as const;
export type Intent = (typeof INTENTS)[number];

export const ClassifyOutput = z.object({
  intent: z.enum(INTENTS),
  needs_clarification: z.boolean(),
  complexity: z.union([z.literal(0), z.literal(1), z.literal(2)]),
});
export type ClassifyOutput = z.infer<typeof ClassifyOutput>;

export const CLASSIFY_SCHEMA: JsonSchemaSpec = {
  name: "classification",
  schema: {
    type: "object",
    properties: {
      intent: { type: "string", enum: [...INTENTS] },
      needs_clarification: { type: "boolean" },
      complexity: { type: "integer", enum: [0, 1, 2] },
    },
    required: ["intent", "needs_clarification", "complexity"],
  },
};

export const MODERATION_CATEGORIES = [
  "none",
  "hate",
  "harassment",
  "sexual",
  "violence",
  "self_harm",
  "spam",
  "personal_data",
  "other",
] as const;

export const ModerateOutput = z.object({
  violates: z.boolean(),
  category: z.enum(MODERATION_CATEGORIES),
});

export const MODERATE_SCHEMA: JsonSchemaSpec = {
  name: "moderation",
  schema: {
    type: "object",
    properties: {
      violates: { type: "boolean" },
      category: { type: "string", enum: [...MODERATION_CATEGORIES] },
    },
    required: ["violates", "category"],
  },
};

export const SuggestOutput = z.object({
  mods: z
    .array(
      z.preprocess(
        (m) => {
          // patch_json (structured output) → patch. An unparseable patch becomes a no-op, which
          // suggestMods drops (empty diff), so one bad item never discards the others.
          if (typeof m !== "object" || m === null || !("patch_json" in m)) return m;
          const { patch_json, ...rest } = m as Record<string, unknown>;
          const p = typeof patch_json === "string" ? parseJsonField(patch_json) : null;
          const ok =
            p?.ok && typeof p.value === "object" && p.value !== null && !Array.isArray(p.value);
          return { ...rest, patch: ok ? p.value : {} };
        },
        z.object({
          title: z.string().min(1).max(80),
          description: z.string().max(500).default(""),
          patch: z.record(z.string(), z.unknown()),
        }),
      ),
    )
    .max(10),
});

export const SUGGEST_SCHEMA: JsonSchemaSpec = {
  name: "suggestions",
  schema: {
    type: "object",
    properties: {
      mods: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: s("short name of the twist"),
            description: s("one sentence"),
            patch_json: s("JSON merge patch (RFC 7386) over the current spec, as one JSON string"),
          },
          required: ["title", "description", "patch_json"],
        },
      },
    },
    required: ["mods"],
  },
};

export const PROBE_SCHEMA: JsonSchemaSpec = {
  name: "probe",
  schema: {
    type: "object",
    properties: { answer: { type: "string", enum: ["pong"] } },
    required: ["answer"],
  },
};
