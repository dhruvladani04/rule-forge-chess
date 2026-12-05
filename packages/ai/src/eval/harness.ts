import { loadPreset } from "@rf/spec";
import type { RuleSpec } from "@rf/spec/core";
import { compileRules, type CompileResult, type QA } from "../compile.js";
import { AIError } from "../errors.js";
import { checkProperties, type Prop } from "../evalProps.js";
import type { Runtime } from "../registry.js";
import type { AISettings } from "../types.js";
import type { CallRecord } from "../usage.js";

/**
 * Eval runner for the 150-request suite (06 §Evaluation suite, §As built #11). It drives the real
 * compileRules pipeline (classify → compile → clarify with defaults → validate → repair) through our
 * own adapters, so the score measures the product, not a bare model call.
 */
export interface EvalCase {
  id: string;
  category: "edit" | "new" | "mechanic" | "ambiguous" | "reject" | "preserve";
  mode: "new" | "edit";
  current: string | null;
  expect: "ok" | "ok_or_clarify" | "reject";
  complexity: 0 | 1 | 2;
  text: string;
  props: Prop[];
}

export interface CaseOutcome {
  id: string;
  category: EvalCase["category"];
  complexity: EvalCase["complexity"];
  expect: EvalCase["expect"];
  /** Final pipeline status, or "error" when a call threw (network, quota, …). */
  status: CompileResult["status"] | "error";
  /** The model asked questions and the runner answered with the defaults. */
  clarified: boolean;
  /** Correct on the first compile output. Rejects: refused without any repair. */
  firstTryValid: boolean;
  /** Correct within the repair budget. */
  afterRepairValid: boolean;
  repairs: number;
  propsPassed: number;
  propsTotal: number;
  propFailures: string[];
  error?: { kind: string; message: string };
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Null when any call's price is unknown. */
  costUsd: number | null;
  ms: number;
  models: string[];
}

export interface RunCaseContext {
  settings: AISettings;
  runtime: Runtime;
}

/** Run one case end to end; clarifications are answered with each question's default. */
export async function runCase(c: EvalCase, ctx: RunCaseContext): Promise<CaseOutcome> {
  const current: RuleSpec | undefined = c.current ? loadPreset(c.current) : undefined;
  const calls: CallRecord[] = [];
  const clock = ctx.runtime.now ?? Date.now;
  const t0 = clock();
  let clarified = false;
  try {
    const run = (answers?: QA[]) =>
      compileRules(
        { text: c.text, mode: c.mode, current, answers },
        { settings: ctx.settings, actor: "eval", runtime: ctx.runtime },
      );
    let r = await run();
    calls.push(...r.meta.calls);
    if (r.status === "clarify") {
      clarified = true;
      r = await run(r.questions.map((q) => ({ id: q.id, q: q.q, answer: q.default })));
      calls.push(...r.meta.calls);
    }
    return grade(c, r, current, { calls, clarified, ms: clock() - t0 });
  } catch (e) {
    const error =
      e instanceof AIError
        ? // detail is the provider's own message, already scrubbed of keys by AIError.
          {
            kind: e.kind,
            message: e.detail ? `${e.message} (${e.detail.slice(0, 400)})` : e.message,
          }
        : { kind: "exception", message: e instanceof Error ? e.message : String(e) };
    return { ...base(c, calls, clarified, clock() - t0), status: "error", error };
  }
}

function base(c: EvalCase, calls: readonly CallRecord[], clarified: boolean, ms: number) {
  const known = calls.every((x) => x.costUsd !== undefined);
  return {
    id: c.id,
    category: c.category,
    complexity: c.complexity,
    expect: c.expect,
    clarified,
    firstTryValid: false,
    afterRepairValid: false,
    repairs: 0,
    propsPassed: 0,
    propsTotal: c.props.length,
    propFailures: [] as string[],
    calls: calls.length,
    inputTokens: calls.reduce((n, x) => n + x.usage.inputTokens, 0),
    outputTokens: calls.reduce((n, x) => n + x.usage.outputTokens, 0),
    costUsd: known ? calls.reduce((n, x) => n + (x.costUsd ?? 0), 0) : null,
    ms,
    models: [...new Set(calls.map((x) => `${x.provider}:${x.model}`))],
  };
}

/** Score a final result against the case's expectation and properties. */
export function grade(
  c: EvalCase,
  r: CompileResult,
  current: RuleSpec | undefined,
  run: { calls: readonly CallRecord[]; clarified: boolean; ms: number },
): CaseOutcome {
  const o: CaseOutcome = { ...base(c, run.calls, run.clarified, run.ms), status: r.status };
  if (r.status === "ok" || r.status === "failed") o.repairs = r.meta.repairs;
  if (c.expect === "reject") {
    o.firstTryValid = o.afterRepairValid = r.status === "reject";
    return o;
  }
  if (r.status !== "ok") {
    o.propFailures = [`status ${r.status}`];
    return o;
  }
  o.afterRepairValid = true;
  o.firstTryValid = r.meta.firstTryValid;
  const p = checkProperties(r.spec, c.props, current);
  o.propsPassed = p.passed;
  o.propFailures = p.results
    .filter((x) => !x.pass)
    .map((x) => `${JSON.stringify(x.prop)}: ${x.why ?? ""}`);
  return o;
}

/** Run cases with bounded concurrency; `onCase` sees each outcome as it lands (progress, cost guard). */
export async function runSuite(
  cases: readonly EvalCase[],
  ctx: RunCaseContext,
  opts: {
    concurrency?: number;
    onCase?: (o: CaseOutcome, done: number) => void;
    shouldStop?: () => boolean;
  } = {},
): Promise<CaseOutcome[]> {
  const out: CaseOutcome[] = new Array<CaseOutcome>(cases.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    for (;;) {
      if (opts.shouldStop?.()) return;
      const i = next++;
      const c = cases[i];
      if (!c) return;
      out[i] = await runCase(c, ctx);
      opts.onCase?.(out[i], ++done);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  return out.filter((x): x is CaseOutcome => x !== undefined);
}

/** A smoke sample that keeps the category mix: round-robin across categories in suite order. */
export function sampleCases(cases: readonly EvalCase[], n: number): EvalCase[] {
  const byCat = new Map<string, EvalCase[]>();
  for (const c of cases) byCat.set(c.category, [...(byCat.get(c.category) ?? []), c]);
  const queues = [...byCat.values()];
  const out: EvalCase[] = [];
  for (let round = 0; out.length < n && queues.some((q) => q.length > round); round++)
    for (const q of queues) {
      const c = q[round];
      if (c && out.length < n) out.push(c);
    }
  return out;
}

export type CompatLabel = "recommended" | "works" | "not_recommended";

/** 06 targets: recommended ≥ 85% first try and ≥ 97% after repair; works ≥ 80% after repair. */
export function labelFor(firstTry: number, afterRepair: number): CompatLabel {
  if (firstTry >= 0.85 && afterRepair >= 0.97) return "recommended";
  if (afterRepair >= 0.8) return "works";
  return "not_recommended";
}

export interface Spread {
  min: number;
  median: number;
  p95: number;
  max: number;
}

export function spread(values: readonly number[]): Spread | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] ?? 0;
  return { min: s[0] ?? 0, median: q(0.5), p95: q(0.95), max: s[s.length - 1] ?? 0 };
}

export interface EvalSummary {
  provider: string;
  model: string;
  runAt: string;
  promptVersion: string;
  cases: number;
  /** The run covered the whole suite (only full runs feed the compatibility table). */
  full: boolean;
  firstTryValid: number;
  afterRepairValid: number;
  /** Property assertions passed / asserted, over non-reject cases (non-ok results score 0). */
  propertyPassRate: number;
  /** Cases whose properties all passed, over non-reject cases with properties. */
  casesAllPropsPass: number;
  rejectAccuracy: number;
  clarified: number;
  errors: number;
  avgRepairs: number;
  label: CompatLabel;
  byCategory: Record<string, { cases: number; firstTryValid: number; afterRepairValid: number }>;
  costUsd: {
    total: number | null;
    perCase: Spread | null;
    byComplexity: Record<string, Spread | null>;
  };
  latencyMs: Spread | null;
  tokens: { input: number; output: number };
}

const rate = (n: number, d: number) => (d === 0 ? 0 : Math.round((n / d) * 10_000) / 10_000);

export function summarize(
  outcomes: readonly CaseOutcome[],
  info: {
    provider: string;
    model: string;
    runAt: string;
    promptVersion: string;
    suiteSize: number;
  },
): EvalSummary {
  const n = outcomes.length;
  const first = outcomes.filter((o) => o.firstTryValid).length;
  const after = outcomes.filter((o) => o.afterRepairValid).length;
  const graded = outcomes.filter((o) => o.expect !== "reject");
  const withProps = graded.filter((o) => o.propsTotal > 0);
  const rejects = outcomes.filter((o) => o.expect === "reject");
  const byCategory: EvalSummary["byCategory"] = {};
  for (const o of outcomes) {
    const b = (byCategory[o.category] ??= { cases: 0, firstTryValid: 0, afterRepairValid: 0 });
    b.cases++;
    if (o.firstTryValid) b.firstTryValid++;
    if (o.afterRepairValid) b.afterRepairValid++;
  }
  const costs = outcomes.map((o) => o.costUsd);
  const knownCosts = costs.filter((x): x is number => x !== null);
  const byComplexity: Record<string, Spread | null> = {};
  for (const k of [0, 1, 2])
    byComplexity[String(k)] = spread(
      outcomes.filter((o) => o.complexity === k && o.costUsd !== null).map((o) => o.costUsd ?? 0),
    );
  const firstTryValid = rate(first, n);
  const afterRepairValid = rate(after, n);
  return {
    provider: info.provider,
    model: info.model,
    runAt: info.runAt,
    promptVersion: info.promptVersion,
    cases: n,
    full: n === info.suiteSize,
    firstTryValid,
    afterRepairValid,
    propertyPassRate: rate(
      graded.reduce((s, o) => s + o.propsPassed, 0),
      graded.reduce((s, o) => s + o.propsTotal, 0),
    ),
    casesAllPropsPass: rate(
      withProps.filter((o) => o.propsPassed === o.propsTotal).length,
      withProps.length,
    ),
    rejectAccuracy: rate(rejects.filter((o) => o.afterRepairValid).length, rejects.length),
    clarified: outcomes.filter((o) => o.clarified).length,
    errors: outcomes.filter((o) => o.status === "error").length,
    avgRepairs: rate(
      outcomes.reduce((s, o) => s + o.repairs, 0),
      n,
    ),
    label: labelFor(firstTryValid, afterRepairValid),
    byCategory,
    costUsd: {
      total: knownCosts.length === n && n > 0 ? knownCosts.reduce((a, b) => a + b, 0) : null,
      perCase: knownCosts.length === n ? spread(knownCosts) : null,
      byComplexity,
    },
    latencyMs: spread(outcomes.map((o) => o.ms)),
    tokens: {
      input: outcomes.reduce((s, o) => s + o.inputTokens, 0),
      output: outcomes.reduce((s, o) => s + o.outputTokens, 0),
    },
  };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number | null | undefined) =>
  x === null || x === undefined ? "n/a" : `$${x.toFixed(4)}`;

/** evals/compatibility.md from the latest full run per provider/model. */
export function renderCompatibilityMd(summaries: readonly EvalSummary[]): string {
  const rows = latestFull(summaries).map(
    (s) =>
      `| ${s.provider} | \`${s.model}\` | ${s.label.replace("_", " ")} | ${pct(s.firstTryValid)} | ${pct(s.afterRepairValid)} | ${pct(s.propertyPassRate)} | ${usd(s.costUsd.perCase?.median)} | ${usd(s.costUsd.perCase?.p95)} | ${s.promptVersion} | ${s.runAt.slice(0, 10)} |`,
  );
  return [
    "# Model compatibility",
    "",
    "Generated by `pnpm --filter @rf/ai eval:ai` from `evals/results/*.json`. Do not edit by hand.",
    "",
    "Scores are over the 150-request suite through the full pipeline (classify, compile, clarify with defaults, validate, up to 2 repairs).",
    "**Recommended**: ≥ 85% valid first try and ≥ 97% after repair. **Works**: ≥ 80% after repair.",
    "",
    "| Provider | Model | Label | First try | After repair | Properties | Median cost | p95 cost | Prompts | Run |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...(rows.length ? rows : ["| (no full runs yet) | | | | | | | | | |"]),
    "",
  ].join("\n");
}

/** src/compat.generated.ts, read by Settings → AI models. */
export function renderCompatTs(summaries: readonly EvalSummary[]): string {
  const entries = latestFull(summaries).map((s) => ({
    provider: s.provider,
    model: s.model,
    label: s.label,
    firstTryValid: s.firstTryValid,
    afterRepairValid: s.afterRepairValid,
    propertyPassRate: s.propertyPassRate,
    cases: s.cases,
    medianCostUsd: s.costUsd.perCase?.median ?? null,
    runAt: s.runAt,
  }));
  return `// Generated by scripts/eval.mjs from evals/results/*.json. Do not edit by hand.
// Compatibility table shown in Settings → AI models (06 §Evaluation suite).
export interface CompatEntry {
  provider: string;
  model: string;
  label: "recommended" | "works" | "not_recommended";
  firstTryValid: number;
  afterRepairValid: number;
  propertyPassRate: number;
  cases: number;
  medianCostUsd: number | null;
  runAt: string;
}

export const COMPATIBILITY: readonly CompatEntry[] = ${JSON.stringify(entries, null, 2)};
`;
}

function latestFull(summaries: readonly EvalSummary[]): EvalSummary[] {
  const best = new Map<string, EvalSummary>();
  for (const s of summaries) {
    if (!s.full) continue;
    const k = `${s.provider}:${s.model}`;
    const prev = best.get(k);
    if (!prev || prev.runAt < s.runAt) best.set(k, s);
  }
  return [...best.values()].sort((a, b) =>
    `${a.provider}:${a.model}`.localeCompare(`${b.provider}:${b.model}`),
  );
}
