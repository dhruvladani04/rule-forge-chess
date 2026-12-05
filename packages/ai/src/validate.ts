import type { CompiledRules } from "@rf/engine";
import type { RuleSpec } from "@rf/spec/core";
import { checkL1, quickCheck, type Finding } from "@rf/validation";

export interface Validation {
  ok: boolean;
  spec: RuleSpec | null;
  rules: CompiledRules | null;
  /** Errors that block (sent to the repair prompt). */
  errors: Finding[];
  /** Warnings and info kept for the result. */
  notes: Finding[];
  /** Which gate failed. */
  failedAt: "schema" | "quick_check" | null;
}

const MAX_SPEC_BYTES = 64 * 1024;

/** The real gate (06): Zod normalize + engine compile (L0/L1), then the L2 quick check. */
export function validateSpec(raw: unknown): Validation {
  if (raw === undefined || raw === null || typeof raw !== "object" || Array.isArray(raw))
    return fail("schema", [
      { level: "error", code: "NO_SPEC", message: "The result has no spec object." },
    ]);
  if (JSON.stringify(raw).length > MAX_SPEC_BYTES)
    return fail("schema", [
      { level: "error", code: "SPEC_TOO_LARGE", message: "The spec is larger than 64 KB." },
    ]);
  const l1 = checkL1(raw);
  const errors = l1.findings.filter((f) => f.level === "error");
  const notes = l1.findings.filter((f) => f.level !== "error");
  if (errors.length || !l1.spec || !l1.rules)
    return { ok: false, spec: l1.spec, rules: l1.rules, errors, notes, failedAt: "schema" };
  let report;
  try {
    report = quickCheck(l1.rules);
  } catch (e) {
    return {
      ok: false,
      spec: l1.spec,
      rules: l1.rules,
      errors: [
        {
          level: "error",
          code: "ENGINE_ERROR",
          message: `The engine failed while test-playing: ${e instanceof Error ? e.message : String(e)}`,
        },
      ],
      notes,
      failedAt: "quick_check",
    };
  }
  const qErrors = report.findings.filter((f) => f.level === "error");
  const qNotes = report.findings.filter((f) => f.level !== "error");
  if (!report.passed)
    return {
      ok: false,
      spec: l1.spec,
      rules: l1.rules,
      errors: qErrors.length
        ? qErrors
        : [{ level: "error", code: "QUICK_CHECK_FAILED", message: "Test games failed." }],
      notes: [...notes, ...qNotes],
      failedAt: "quick_check",
    };
  return {
    ok: true,
    spec: l1.spec,
    rules: l1.rules,
    errors: [],
    notes: [...notes, ...qNotes],
    failedAt: null,
  };
}

function fail(at: Validation["failedAt"], errors: Finding[]): Validation {
  return { ok: false, spec: null, rules: null, errors, notes: [], failedAt: at };
}

/** Findings as the repair prompt wants them: code, message, editor path when known. */
export function repairFindings(errors: readonly Finding[]) {
  return errors.map((f) => ({
    code: f.code,
    message: f.message,
    ...(typeof f.fix === "string" && f.fix.startsWith("editor:") ? { path: f.fix.slice(7) } : {}),
    ...(f.evidence ? { evidence: f.evidence } : {}),
  }));
}
