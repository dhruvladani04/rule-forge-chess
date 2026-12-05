import { tableFor } from "./board.js";
import { genPieceMoves } from "./movegen.js";
import type { CompiledRules, GameState, Side } from "./types.js";

/**
 * Is any royal of `side` capturable by a single opponent ply? (05 §Check enforcement; Q14: any
 * royal counts.) Frozen opponents give no check; immune or shielded royals are safe.
 */
export function royalsCapturable(rules: CompiledRules, s: GameState, side: Side): boolean {
  const table = tableFor(rules, s.phase);
  let hasRoyal = false;
  for (const p of s.pieces) {
    if (p && p.side === side && table.pieces[p.type]?.royal) {
      hasRoyal = true;
      break;
    }
  }
  if (!hasRoyal) return false;
  const opp: Side = side === 0 ? 1 : 0;
  return genPieceMoves({ rules, s, table, side: opp, capturesOnly: true }, (m) => {
    if (m.kind !== "move") return false;
    for (const sq of m.captures) {
      const id = s.board[sq] ?? -1;
      const q = id >= 0 ? s.pieces[id] : null;
      if (q && q.side === side && table.pieces[q.type]?.royal) return true;
    }
    return false;
  });
}

/** Would a royal of `side` standing on `sq` be capturable? (castling path checks) */
export function squareAttacked(
  rules: CompiledRules,
  s: GameState,
  royalId: number,
  sq: number,
): boolean {
  const p = s.pieces[royalId];
  if (!p) return false;
  if (p.square === sq) return royalsCapturable(rules, s, p.side);
  const board = s.board.slice();
  board[p.square] = -1;
  if ((board[sq] ?? -1) >= 0) return true;
  board[sq] = royalId;
  const pieces = s.pieces.slice();
  pieces[royalId] = { ...p, square: sq };
  return royalsCapturable(rules, { ...s, board, pieces }, p.side);
}
