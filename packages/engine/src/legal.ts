import { consumesTurn, genAbilities } from "./abilities.js";
import { applyInternal } from "./apply.js";
import { royalsCapturable } from "./attack.js";
import { tableFor } from "./board.js";
import { genPieceMoves, type GenCtx } from "./movegen.js";
import { moveKey } from "./notation.js";
import { genCastling } from "./special.js";
import type { CompiledRules, GameState, Move } from "./types.js";

/** Pseudo-legal moves: piece moves, castling, abilities and pass, deduplicated by key. */
export function pseudoMoves(rules: CompiledRules, s: GameState, includeAbilities: boolean): Move[] {
  const table = tableFor(rules, s.phase);
  const g: GenCtx = { rules, s, table, side: s.sideToMove, capturesOnly: false };
  const out: Move[] = [];
  const seen = new Set<string>();
  const add = (m: Move) => {
    const key = moveKey(m);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(m);
    }
    return false;
  };
  genPieceMoves(g, add);
  genCastling(g, add);
  if (includeAbilities) genAbilities(g, add);
  if (rules.spec.turn.passAllowed) add({ kind: "pass" });
  return out;
}

/** Would playing `m` leave a royal of the mover capturable? (05 §Check enforcement) */
export function leavesRoyalCapturable(rules: CompiledRules, s: GameState, m: Move): boolean {
  if (m.kind === "ability" && rules.abilityById.get(m.ability)?.kind === "undo") return false;
  const mode = rules.boardTriggers ? "legal" : "fast";
  const after = m.kind === "pass" ? s : applyInternal(rules, s, m, mode).state;
  return royalsCapturable(rules, after, s.sideToMove);
}

/** Legal moves for the side to move (05). Empty once the game has a result. */
export function legalMoves(
  rules: CompiledRules,
  s: GameState,
  opts: { includeAbilities?: boolean } = {},
): Move[] {
  if (s.result) return [];
  const table = tableFor(rules, s.phase);
  let moves = pseudoMoves(rules, s, opts.includeAbilities !== false);
  if (table.checkEnforced) moves = moves.filter((m) => !leavesRoyalCapturable(rules, s, m));
  if (
    rules.spec.turn.mustCapture &&
    moves.some((m) => m.kind === "move" && m.captures.length > 0)
  ) {
    moves = moves.filter((m) => {
      if (m.kind === "move") return m.captures.length > 0;
      if (m.kind === "ability") {
        const a = rules.abilityById.get(m.ability);
        return a !== undefined && !consumesTurn(a);
      }
      return false;
    });
  }
  return moves;
}
