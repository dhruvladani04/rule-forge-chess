import { specDiff, type DiffEntry } from "@rf/spec";
import { specHash, type RuleSpec } from "@rf/spec/core";
import type { Finding } from "@rf/validation";
import { CACHE_TTL_MS, cacheKey, type Cache } from "./cache/index.js";
import { preflight, type Preflight } from "./decision/tasks.js";
import {
  ENVELOPE_SCHEMA,
  parseEnvelope,
  type Envelope,
  type ExtensionProposal,
  type Intent,
  type Question,
} from "./envelope.js";
import { AIError } from "./errors.js";
import { explainText } from "./explain.js";
import { guard } from "./guard.js";
import {
  PROMPT_VERSION,
  buildCompile,
  buildRepair,
  type BuiltPrompt,
  type CompileMode,
  type QA,
} from "./prompts/build.js";
import type { QuotaChecker, RateLimiter } from "./quota.js";
import { callContext, completeOn, resolveSlots, type Runtime } from "./registry.js";
import { Run } from "./run.js";
import { STRINGS, fmt } from "./strings.js";
import type { AISettings, Slot } from "./types.js";
import { callRecord, totals, type CallRecord } from "./usage.js";
import { repairFindings, validateSpec } from "./validate.js";

export type { CompileMode, QA } from "./prompts/build.js";

export interface CompileInput {
  text: string;
  current?: RuleSpec | undefined;
  answers?: readonly QA[] | undefined;
  mode: CompileMode;
}

export interface CompileContext {
  settings: AISettings;
  /** userId or guestId: quota and rate-limit key. */
  actor: string;
  locale?: string;
  runtime: Runtime;
  cache?: Cache | undefined;
  /** Platform trial quota (only when the platform key is used). */
  quota?: QuotaChecker | undefined;
  /** Per-user rate limit (proxy mode). */
  rateLimiter?: RateLimiter | undefined;
  budget?: { maxRepairs?: number; maxTokens?: number };
}

export type Stage =
  | "guard"
  | "cache"
  | "classify"
  | "compile"
  | "validate"
  | "quick_check"
  | "repair"
  | "explain"
  | "done";

export interface Progress {
  stage: Stage;
  attempt?: number;
  model?: string;
}

export interface RunMeta {
  calls: CallRecord[];
  totals: ReturnType<typeof totals>;
  cacheHit: boolean;
  /** Repair rounds used (0-2). */
  repairs: number;
  /** Valid on the first compile output, before any repair (06 §As built #3). */
  firstTryValid: boolean;
  /** The injection screen matched. */
  flagged: boolean;
  intent?: Intent;
  preflight?: Omit<Preflight, "calls">;
  promptVersion: string;
  ms: number;
}

export type CompileResult =
  | {
      status: "ok";
      spec: RuleSpec;
      summary: string;
      assumptions: string[];
      diff: DiffEntry[];
      findings: Finding[];
      extension?: ExtensionProposal;
      meta: RunMeta;
    }
  | { status: "clarify"; questions: Question[]; summary: string; meta: RunMeta }
  | { status: "reject"; reason: string; code: string; meta: RunMeta }
  | { status: "answer"; text: string; meta: RunMeta }
  | { status: "failed"; reason: string; findings: Finding[]; lastSpec?: unknown; meta: RunMeta };

export type CompileRun = Run<Progress, CompileResult>;

const DEFAULT_MAX_REPAIRS = 2;
const DEFAULT_MAX_TOKENS = 32_768;

/** The compile pipeline of 06 (flowchart): guard → classify → compile → clarify → validate → repair. */
export function compileRules(input: CompileInput, ctx: CompileContext): CompileRun {
  return new Run<Progress, CompileResult>((emit) => pipeline(input, ctx, emit));
}

async function pipeline(
  input: CompileInput,
  ctx: CompileContext,
  emit: (p: Progress) => void,
): Promise<CompileResult> {
  const rt = ctx.runtime;
  const clock = () => (rt.now ? rt.now() : Date.now());
  const t0 = clock();
  const slots = resolveSlots(ctx.settings);
  const calls: CallRecord[] = [];
  const maxRepairs = ctx.budget?.maxRepairs ?? DEFAULT_MAX_REPAIRS;
  const maxTokens = ctx.budget?.maxTokens ?? DEFAULT_MAX_TOKENS;
  let flagged = false;
  let pf: Preflight | undefined;
  let repairs = 0;
  let firstTryValid = false;
  const meta = (cacheHit = false): RunMeta => ({
    calls,
    totals: totals(calls),
    cacheHit,
    repairs,
    firstTryValid,
    flagged,
    ...(pf ? { intent: pf.intent, preflight: omitCalls(pf) } : {}),
    promptVersion: PROMPT_VERSION,
    ms: clock() - t0,
  });

  emit({ stage: "guard" });
  const g = await guard({
    text: input.text,
    mode: input.mode,
    actor: ctx.actor,
    now: clock(),
    quota: ctx.quota,
    rateLimiter: slots.mode === "proxy" ? ctx.rateLimiter : undefined,
  });
  if (!g.ok) return { status: "reject", reason: g.reason, code: g.code, meta: meta() };
  flagged = g.flagged;
  const text = g.text;

  const key = ctx.cache
    ? cacheKey({
        promptVersion: PROMPT_VERSION,
        text,
        specHash: input.current ? specHash(input.current) : null,
        answers: input.answers ?? null,
        mode: input.mode,
        model: `${slots.main.provider}:${slots.main.model}`,
      })
    : undefined;
  if (ctx.cache && key) {
    emit({ stage: "cache" });
    const hit = await ctx.cache.get(key);
    if (isOkResult(hit)) return { ...hit, meta: { ...meta(true), calls: [] } };
  }

  const answered = !!input.answers?.length;
  if (!answered && input.mode !== "surprise") {
    emit({ stage: "classify" });
    pf = await preflight(rt, ctx.settings, text, !!input.current);
    calls.push(...pf.calls);
    if (pf.intent === "off_topic")
      return {
        status: "reject",
        reason: STRINGS.compile.offTopic,
        code: "off_topic",
        meta: meta(),
      };
    if (pf.intent === "explain") {
      emit({ stage: "explain" });
      const a = await explainText(rt, ctx.settings, input.current ?? null, text);
      calls.push(a.call);
      return { status: "answer", text: a.text, meta: meta() };
    }
  }

  // Complexity routing (06 §As built #5): only a confident decision answer sends work to Fast.
  const slot: Slot =
    pf?.complexity === 0 && pf.source.complexity === "decision" ? slots.fast : slots.main;
  const noQuestions = answered || pf?.needsClarification === false;

  const call = async (prompt: BuiltPrompt, stage: "compile" | "repair", s: Slot) => {
    emit({ stage, attempt: repairs, model: s.model });
    const t = clock();
    const r = await completeOn(rt, slots.mode, s, {
      ...prompt,
      schema: ENVELOPE_SCHEMA,
      maxTokens,
      cacheHint: true,
    });
    calls.push(callRecord(stage, s.provider, r.model, r.usage, clock() - t, s.model));
    return { envelope: parseEnvelope(r.json), raw: r.json };
  };

  let prompt = buildCompile({
    text,
    mode: input.mode,
    current: input.current,
    answers: input.answers,
    noQuestions,
  });
  let out = await safeCall(() => call(prompt, "compile", slot));
  const assumptions: string[] = [];

  // Clarify loop: at most one round of questions (06 §As built #4).
  if (out.envelope?.status === "clarify") {
    const qs = out.envelope.questions;
    if (!noQuestions && qs.length > 0)
      return { status: "clarify", questions: qs, summary: out.envelope.summary, meta: meta() };
    const defaults: QA[] = qs.map((q) => ({ id: q.id, q: q.q, answer: q.default }));
    for (const q of qs)
      assumptions.push(fmt(STRINGS.compile.defaultApplied, { answer: q.default, question: q.q }));
    prompt = buildCompile({
      text,
      mode: input.mode,
      current: input.current,
      answers: [...(input.answers ?? []), ...defaults],
      noQuestions: true,
    });
    out = await safeCall(() => call(prompt, "compile", slot));
  }
  if (out.envelope?.status === "reject")
    return {
      status: "reject",
      reason: out.envelope.reason || STRINGS.compile.offTopic,
      code: "model",
      meta: meta(),
    };

  // Validate → repair loop (max 2 rounds).
  for (;;) {
    const env = out.envelope;
    emit({ stage: "validate", attempt: repairs });
    const v =
      env && (env.status === "ok" || env.status === "extension")
        ? validateSpec(env.spec)
        : validateSpec(undefined);
    if (v.failedAt === "quick_check" || v.ok) emit({ stage: "quick_check", attempt: repairs });
    if (v.ok && v.spec && env) {
      if (repairs === 0) firstTryValid = true;
      const result: CompileResult = {
        status: "ok",
        spec: v.spec,
        summary: env.summary,
        assumptions: [...assumptions, ...env.assumptions],
        diff: input.current ? specDiff(input.current, v.spec) : [],
        findings: v.notes,
        ...(env.status === "extension" && env.extension ? { extension: env.extension } : {}),
        meta: meta(),
      };
      if (ctx.cache && key) await ctx.cache.set(key, result, CACHE_TTL_MS);
      emit({ stage: "done" });
      return result;
    }
    if (repairs >= maxRepairs)
      return {
        status: "failed",
        reason: fmt(STRINGS.compile.failed, { n: maxRepairs }),
        findings: v.errors,
        ...(env?.spec !== undefined ? { lastSpec: env.spec } : {}),
        meta: meta(),
      };
    repairs++;
    const errors =
      env === null
        ? [{ code: "INVALID_OUTPUT", message: "The output was not a valid result object." }]
        : env.specError
          ? [{ code: "INVALID_SPEC_JSON", message: env.specError }]
          : env.status === "clarify"
            ? [
                {
                  code: "NO_QUESTIONS",
                  message: "Questions are not allowed now; return status ok with a spec.",
                },
              ]
            : repairFindings(v.errors);
    prompt = buildRepair(prompt, out.raw ?? null, errors);
    out = await safeCall(() => call(prompt, "repair", slots.main));
  }
}

/** An unusable model answer becomes a repairable finding; account/key problems propagate. */
async function safeCall(
  f: () => Promise<{ envelope: Envelope | null; raw: unknown }>,
): Promise<{ envelope: Envelope | null; raw: unknown }> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof AIError && e.kind === "invalid_output") return { envelope: null, raw: null };
    throw e;
  }
}

function isOkResult(v: unknown): v is Extract<CompileResult, { status: "ok" }> {
  return (
    typeof v === "object" &&
    v !== null &&
    (v as { status?: unknown }).status === "ok" &&
    typeof (v as { spec?: unknown }).spec === "object"
  );
}

function omitCalls(p: Preflight): Omit<Preflight, "calls"> {
  const { calls: _calls, ...rest } = p;
  return rest;
}

// Re-exported for callers that build contexts by hand.
export { callContext };
