import { applyInternal } from "./apply.js";
import { royalsCapturable } from "./attack.js";
import { tableFor } from "./board.js";
import { legalMoves } from "./legal.js";
import { moveKey } from "./notation.js";
import type { CompiledRules, GameEvent, GameState, Move, Outcome } from "./types.js";

export class IllegalMoveError extends Error {
  constructor(public readonly move: Move) {
    super(`Illegal move ${moveKey(move)}`);
    this.name = "IllegalMoveError";
  }
}

/**
 * Apply one move through the full pipeline (05). Validates legality unless `trusted` (perft,
 * search, replays of already-validated logs). Never mutates `s`.
 */
export function applyMove(
  rules: CompiledRules,
  s: GameState,
  m: Move,
  opts: { trusted?: boolean } = {},
): { state: GameState; events: GameEvent[] } {
  if (!opts.trusted) {
    const key = moveKey(m);
    const legal = legalMoves(rules, s).find((x) => moveKey(x) === key);
    if (!legal) throw new IllegalMoveError(m);
    m = legal; // use the engine's own move object (captures etc. are authoritative)
  }
  return applyInternal(rules, s, m, "full");
}

/** The game result, including checkmate, stalemate and no-moves (04 §Win and draw). */
export function outcome(rules: CompiledRules, s: GameState): Outcome | null {
  if (s.result) return s.result;
  if (legalMoves(rules, s).length) return null;
  const side = s.sideToMove;
  const other = side === 0 ? 1 : 0;
  const table = tableFor(rules, s.phase);
  if (table.checkEnforced) {
    if (royalsCapturable(rules, s, side)) return { winner: other, reason: "checkmate" };
    return rules.spec.draw.stalemate === "lose"
      ? { winner: other, reason: "stalemate" }
      : { winner: null, reason: "stalemate" };
  }
  return rules.spec.draw.noMoves === "lose"
    ? { winner: other, reason: "no_moves" }
    : { winner: null, reason: "no_moves" };
}

/** Is the side to move in check (any royal capturable)? */
export const inCheck = (rules: CompiledRules, s: GameState): boolean =>
  royalsCapturable(rules, s, s.sideToMove);
