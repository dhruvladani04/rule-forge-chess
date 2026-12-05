import { activeTable, type CompiledRules, type GameState, type Side } from "@rf/engine";
import type { RuleTable } from "@rf/engine";

// Variant-aware evaluation (08 §Evaluation, FR-BOT-2), in centipawns from `pov`'s point of view.

const PAWN = 100;
const ABILITY_USE = 25;

interface TypeInfo {
  value: number;
  royal: boolean;
  /** Every vector points forward: progress matters (pawn-like). */
  forwardOnly: boolean;
}
const cache = new WeakMap<RuleTable, Map<string, TypeInfo>>();

function infoOf(table: RuleTable, type: string): TypeInfo {
  let m = cache.get(table);
  if (!m) {
    m = new Map();
    cache.set(table, m);
  }
  let info = m.get(type);
  if (!info) {
    const def = table.pieces[type];
    const forwardOnly =
      !!def &&
      def.atoms.length > 0 &&
      def.atoms.every((a) => a.dirs[0].every((v, i) => i % 2 === 0 || v > 0));
    info = { value: def ? def.value : 1, royal: def?.royal ?? false, forwardOnly };
    m.set(type, info);
  }
  return info;
}

const rankOf = (sq: number, W: number, H: number, side: Side) => {
  const r = Math.floor(sq / W) + 1;
  return side === 0 ? r : H + 1 - r;
};
const squareIdx = (name: string, W: number) =>
  (Number(name.slice(1)) - 1) * W + (name.charCodeAt(0) - 97);

export function evaluate(rules: CompiledRules, s: GameState, pov: Side): number {
  const table = activeTable(rules, s);
  const W = rules.width;
  const H = rules.height;
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;
  const centreWeight = 16 / Math.max(W, H);
  const score = [0, 0];
  const pieces = s.pieces;

  for (const p of pieces) {
    if (!p) continue;
    const info = infoOf(table, p.type);
    if (info.royal) continue; // losing the royal ends the game; search sees that directly
    const x = p.square % W;
    const y = Math.floor(p.square / W);
    // Centralisation is the cheap mobility estimate: central pieces reach more squares.
    let v = info.value * PAWN - (Math.abs(x - cx) + Math.abs(y - cy)) * 2 * centreWeight;
    if (info.forwardOnly) v += (rankOf(p.square, W, H, p.side) - 1) * 6;
    score[p.side] = (score[p.side] ?? 0) + v;
  }

  // Goal progress (reach, control, capture_count, last_piece_standing, survive).
  table.win.forEach((w, i) => {
    for (const side of [0, 1] as Side[]) {
      let bonus = 0;
      if ("reach" in w) {
        const { piece, zone } = w.reach;
        const zoneSq = zone === "far_rank" ? null : zone.map((n) => squareIdx(n, W));
        let best = 0;
        for (const p of pieces) {
          if (!p || p.side !== side || (piece !== "*" && p.type !== piece)) continue;
          let progress: number;
          if (!zoneSq) progress = (rankOf(p.square, W, H, side) - 1) / Math.max(1, H - 1);
          else {
            let d = Infinity;
            for (const z of zoneSq) {
              d = Math.min(
                d,
                Math.max(
                  Math.abs((z % W) - (p.square % W)),
                  Math.abs(Math.floor(z / W) - Math.floor(p.square / W)),
                ),
              );
            }
            progress = 1 - d / Math.max(W, H);
          }
          best = Math.max(best, progress);
        }
        bonus += best * best * 80;
      } else if ("control" in w) {
        const squares = new Set(w.control.squares.map((n) => squareIdx(n, W)));
        for (const p of pieces) {
          if (
            p &&
            p.side === side &&
            (w.control.piece === "*" || p.type === w.control.piece) &&
            squares.has(p.square)
          )
            bonus += 40;
        }
        bonus += (s.controlCounters[side][i] ?? 0) * 80;
      } else if ("capture_count" in w) {
        bonus += (s.captures[side] / w.capture_count) * 250;
      } else if ("last_piece_standing" in w) {
        for (const p of pieces)
          if (p && p.side === side && p.type === w.last_piece_standing) bonus += 150;
      } else if ("survive" in w && (w.survive.side === "white" ? 0 : 1) === side) {
        bonus += Math.min(1, s.ply / w.survive.plies) * 200;
      }
      score[side] = (score[side] ?? 0) + bonus;
    }
  });

  // Unused ability uses are worth a little (08).
  for (const side of [0, 1] as Side[]) {
    for (const n of Object.values(s.abilityUses[side]))
      score[side] = (score[side] ?? 0) + n * ABILITY_USE;
  }
  const diff = (score[0] ?? 0) - (score[1] ?? 0);
  return pov === 0 ? diff : -diff;
}

/** Piece value in centipawns for move ordering (MVV-LVA). */
export function pieceValue(rules: CompiledRules, s: GameState, type: string): number {
  const info = infoOf(activeTable(rules, s), type);
  return info.royal ? 50 * PAWN : info.value * PAWN;
}
