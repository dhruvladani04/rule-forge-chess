import type { CompiledRules } from "@rf/engine";
import { runOne, type LevelReport } from "./levels.js";

/**
 * Server spot check (03 §Publish, FR-VAL-10): replay a seeded subset of the games the client claims
 * and compare each result and final stateHash. Deterministic because every game is node-budgeted.
 */
export function spotCheck(
  rules: CompiledRules,
  claimed: LevelReport,
  pick: { count: number; salt: number },
): { ok: boolean; checked: number; mismatches: number[] } {
  const games = claimed.games;
  const chosen = new Set<number>();
  let x = pick.salt >>> 0;
  while (chosen.size < Math.min(pick.count, games.length)) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0; // server-side LCG: the client cannot predict the subset
    chosen.add(x % games.length);
  }
  const mismatches: number[] = [];
  for (const i of chosen) {
    const g = games[i];
    if (!g) continue;
    const rec = runOne(rules, g.kind, g.index, claimed.seed);
    const same =
      rec.finalHash === g.finalHash && JSON.stringify(rec.result) === JSON.stringify(g.result);
    if (!same) mismatches.push(g.index);
  }
  return { ok: mismatches.length === 0, checked: chosen.size, mismatches };
}
