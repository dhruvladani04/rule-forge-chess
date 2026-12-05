import { normalize } from "@rf/spec";
import { compile, type CompiledRules } from "@rf/engine";
import type { RuleSpec } from "@rf/spec/core";
import type { Finding } from "./findings.js";

export interface L1Result {
  spec: RuleSpec | null;
  rules: CompiledRules | null;
  findings: Finding[];
  /** Milliseconds per layer when a clock is injected (FR-VAL-5 budgets: L0 < 5 ms, L1 < 20 ms). */
  timings: { l0: number; l1: number };
}

/** L0 schema + L1 semantic compile, as findings (07, FR-VAL-5). */
export function checkL1(input: unknown, now?: () => number): L1Result {
  const t = now ?? (() => 0);
  const t0 = t();
  const n = normalize(input);
  const t1 = t();
  const findings: Finding[] = [
    ...n.errors.map((e) => ({
      level: "error" as const,
      code: e.code,
      message: e.message,
      fix: `editor:${e.path}` as const,
    })),
    ...n.warnings.map((w) => ({
      level: "warn" as const,
      code: w.code,
      message: w.message,
      fix: `editor:${w.path}` as const,
    })),
  ];
  if (!n.spec) return { spec: null, rules: null, findings, timings: { l0: t1 - t0, l1: 0 } };
  const c = compile(n.spec);
  const t2 = t();
  for (const w of c.warnings)
    findings.push({ level: "warn", code: w.code, message: w.message, fix: `editor:${w.path}` });
  if (!c.ok) {
    for (const e of c.errors)
      findings.push({ level: "error", code: e.code, message: e.message, fix: "ai" });
    return { spec: n.spec, rules: null, findings, timings: { l0: t1 - t0, l1: t2 - t1 } };
  }
  return { spec: n.spec, rules: c.value, findings, timings: { l0: t1 - t0, l1: t2 - t1 } };
}
