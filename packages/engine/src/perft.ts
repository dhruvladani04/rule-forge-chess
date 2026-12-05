import { applyInternal } from "./apply.js";
import { legalMoves } from "./legal.js";
import type { CompiledRules, GameState } from "./types.js";

/** Leaf count to `depth` over piece moves (abilities excluded), counting finished games as one leaf. */
export function perft(rules: CompiledRules, s: GameState, depth: number): number {
  if (depth === 0 || s.result) return 1;
  const moves = legalMoves(rules, s, { includeAbilities: false });
  if (depth === 1) return moves.length;
  let total = 0;
  for (const m of moves) total += perft(rules, applyInternal(rules, s, m, "full").state, depth - 1);
  return total;
}
