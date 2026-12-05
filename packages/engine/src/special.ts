import { squareAttacked } from "./attack.js";
import type { Emit, GenCtx } from "./movegen.js";
import { TILE } from "./types.js";

/**
 * Castling (05 §Semantics): royal and partner unmoved on one rank, ≥ 3 apart, the squares between
 * empty and playable; with check enforced, not out of, through or into check. The royal moves two
 * squares toward the partner, which lands on the square the royal crossed.
 */
export function genCastling(g: GenCtx, emit: Emit): boolean {
  const { rules, s, table, side } = g;
  if (!table.castling.length) return false;
  const W = rules.width;
  for (const c of table.castling) {
    for (const r of s.pieces) {
      if (!r || r.side !== side || r.type !== c.royal || r.moved) continue;
      const ry = Math.floor(r.square / W);
      for (const q of s.pieces) {
        if (!q || q.side !== side || q.type !== c.partner || q.moved || q.id === r.id) continue;
        if (Math.floor(q.square / W) !== ry) continue;
        const dist = (q.square % W) - (r.square % W);
        if (Math.abs(dist) < 3) continue;
        const dir = Math.sign(dist);
        let clear = true;
        for (let f = (r.square % W) + dir; f !== q.square % W; f += dir) {
          const sq = ry * W + f;
          if ((s.board[sq] ?? -1) >= 0 || !rules.playable[sq] || (s.tiles[sq] ?? 0) & TILE.wall) {
            clear = false;
            break;
          }
        }
        if (!clear) continue;
        const kingTo = r.square + 2 * dir;
        const partnerTo = r.square + dir;
        if (table.checkEnforced) {
          if (
            squareAttacked(rules, s, r.id, r.square) ||
            squareAttacked(rules, s, r.id, partnerTo) ||
            squareAttacked(rules, s, r.id, kingTo)
          ) {
            continue;
          }
        }
        if (
          emit({
            kind: "move",
            from: r.square,
            to: kingTo,
            captures: [],
            castle: { from: q.square, to: partnerTo },
          })
        ) {
          return true;
        }
      }
    }
  }
  return false;
}
