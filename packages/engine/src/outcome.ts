import { tableFor } from "./board.js";
import { relativeRank, squareIndex } from "./geometry.js";
import type { CompiledRules, GameState, Outcome, Side } from "./types.js";

/**
 * Win conditions and draws that applyMove decides (05 §Semantics). Every condition is checked for
 * both sides; if both sides win at once the mover wins. Checkmate/stalemate/no-moves come from
 * outcome() because they need a legal-move scan.
 */
export function decide(
  rules: CompiledRules,
  s: GameState,
  mover: Side,
  isPly: boolean,
): Outcome | null {
  const table = tableFor(rules, s.phase);
  const W = rules.width;
  const H = rules.height;
  const winners: Outcome[] = [];
  const anyRoyalType = Object.values(table.pieces).some((p) => p.royal);
  const count = (side: Side, pred: (type: string) => boolean) => {
    let n = 0;
    for (const p of s.pieces) if (p && p.side === side && pred(p.type)) n++;
    return n;
  };

  table.win.forEach((w, i) => {
    for (const side of [0, 1] as Side[]) {
      const other: Side = side === 0 ? 1 : 0;
      if ("capture_royal" in w) {
        if (anyRoyalType && count(side, (t) => table.pieces[t]?.royal === true) === 0) {
          winners.push({ winner: other, reason: "capture_royal" });
        }
      } else if ("eliminate" in w) {
        if (count(side, () => true) === 0) winners.push({ winner: other, reason: "eliminate" });
      } else if ("reach" in w) {
        const { piece, zone } = w.reach;
        const zoneSet = zone === "far_rank" ? null : new Set(zone.map((n) => squareIndex(n, W)));
        for (const p of s.pieces) {
          if (!p || p.side !== side || (piece !== "*" && p.type !== piece)) continue;
          const inZone = zoneSet ? zoneSet.has(p.square) : relativeRank(p.square, W, H, side) === H;
          if (inZone) {
            winners.push({ winner: side, reason: "reach" });
            break;
          }
        }
      } else if ("capture_count" in w) {
        if (s.captures[side] >= w.capture_count)
          winners.push({ winner: side, reason: "capture_count" });
      } else if ("control" in w) {
        if ((s.controlCounters[side][i] ?? 0) >= w.control.turns)
          winners.push({ winner: side, reason: "control" });
      } else if ("last_piece_standing" in w) {
        // Q21: a side loses when its last piece of that type is gone.
        if (count(side, (t) => t === w.last_piece_standing) === 0) {
          winners.push({ winner: other, reason: "last_piece_standing" });
        }
      }
    }
    if ("survive" in w && s.ply >= w.survive.plies) {
      winners.push({ winner: w.survive.side === "white" ? 0 : 1, reason: "survive" });
    }
  });

  if (winners.length) {
    const sides = new Set(winners.map((o) => o.winner));
    if (sides.size > 1) return winners.find((o) => o.winner === mover) ?? winners[0] ?? null;
    return winners[0] ?? null;
  }
  if (!isPly) return null;
  const draw = rules.spec.draw;
  if (s.ply >= draw.maxPlies) return { winner: null, reason: "max_plies" };
  if (draw.repetition !== null) {
    const key = s.history[s.history.length - 1];
    let n = 0;
    for (const h of s.history) if (h === key) n++;
    if (n >= draw.repetition) return { winner: null, reason: "repetition" };
  }
  return null;
}

/** Update `control` counters for `side` at the end of its turn (Q16). */
export function updateControl(rules: CompiledRules, s: GameState, side: Side): void {
  const table = tableFor(rules, s.phase);
  const W = rules.width;
  table.win.forEach((w, i) => {
    if (!("control" in w)) return;
    const squares = new Set(w.control.squares.map((n) => squareIndex(n, W)));
    const piece = w.control.piece;
    let held = false;
    for (const p of s.pieces) {
      if (p && p.side === side && (piece === "*" || p.type === piece) && squares.has(p.square)) {
        held = true;
        break;
      }
    }
    const row = s.controlCounters[side];
    while (row.length < table.win.length) row.push(0);
    row[i] = held ? (row[i] ?? 0) + 1 : 0;
  });
}
