import type { RuleSpec, WinCondition } from "./types.js";

export interface EffectiveRules {
  win: WinCondition[];
  checkEnforced: boolean;
}

/**
 * The one definition of the win/check defaults (04 §Static rules, decided 2026-12-01):
 * - win omitted or empty → [checkmate] with check enforced;
 * - explicit win → check enforced only if a check rule says so, or checkmate is itself a win condition.
 */
export function effectiveRules(spec: Pick<RuleSpec, "win" | "rules">): EffectiveRules {
  const explicit = spec.win !== undefined && spec.win.length > 0;
  const win: WinCondition[] = explicit && spec.win ? spec.win : [{ checkmate: true }];
  const checkRule = spec.rules.find((r) => r.type === "check");
  const checkEnforced = checkRule
    ? checkRule.enforce
    : !explicit || win.some((w) => "checkmate" in w);
  return { win, checkEnforced };
}
