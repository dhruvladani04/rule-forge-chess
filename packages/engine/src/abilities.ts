import { relativeRank } from "./geometry.js";
import type { Emit, GenCtx } from "./movegen.js";
import { LIMITS } from "@rf/spec/core";
import { TILE, type Ability, type CompiledRules, type GameState, type Side } from "./types.js";

/** Royal pieces are valid only if the ability names their type explicitly (05 §Ability contracts). */
function allowed(g: GenCtx, a: Ability, type: string): boolean {
  if (a.pieces === "*") return !g.table.pieces[type]?.royal;
  return a.pieces.includes(type);
}

const ownHalf = (rules: CompiledRules, sq: number, side: Side) =>
  relativeRank(sq, rules.width, rules.height, side) - 1 < rules.height / 2;

/** Undo is offered when the last two plies were the owner's and then the opponent's. */
export function undoAvailable(s: GameState, side: Side): boolean {
  const st = s.undoStack;
  return st.length === 2 && st[0]?.sideToMove === side && st[1]?.sideToMove !== side;
}

/** Empty squares a piece can be placed on (no wall, no void). */
function emptySquares(rules: CompiledRules, s: GameState): number[] {
  const out: number[] = [];
  for (let sq = 0; sq < rules.size; sq++) {
    if (rules.playable[sq] && (s.board[sq] ?? -1) < 0 && !((s.tiles[sq] ?? 0) & TILE.wall))
      out.push(sq);
  }
  return out;
}

export function spawnSquares(rules: CompiledRules, s: GameState, side: Side): number[] {
  const bit = side === 0 ? 1 : 2;
  return emptySquares(rules, s).filter((sq) => {
    if (!((s.tiles[sq] ?? 0) & TILE.spawn) || (s.tiles[sq] ?? 0) & TILE.hazard) return false;
    const owner = (rules.initialTiles[sq] ?? 0) & TILE.spawn ? (rules.spawnOwner[sq] ?? 3) : 3;
    return (owner & bit) !== 0;
  });
}

export function genAbilities(g: GenCtx, emit: Emit): boolean {
  const { rules, s, side } = g;
  if (s.abilityUsedThisTurn) return false;
  for (const a of rules.abilities) {
    if ((s.abilityUses[side][a.id] ?? 0) <= 0 || (s.cooldowns[side][a.id] ?? 0) > 0) continue;
    const ab = (from?: number, to?: number) =>
      emit({
        kind: "ability",
        ability: a.id,
        ...(from !== undefined ? { from } : {}),
        ...(to !== undefined ? { to } : {}),
      });
    switch (a.kind) {
      case "undo":
        if (undoAvailable(s, side) && ab()) return true;
        break;
      case "double_move":
        if (ab()) return true;
        break;
      case "teleport": {
        const targets = emptySquares(rules, s).filter(
          (sq) => a.target !== "own_half" || ownHalf(rules, sq, side),
        );
        for (const p of s.pieces) {
          if (!p || p.side !== side || !allowed(g, a, p.type)) continue;
          for (const to of targets) if (ab(p.square, to)) return true;
        }
        break;
      }
      case "summon": {
        if (s.createdThisTurn >= LIMITS.createdPiecesPerTurn || !a.params?.piece) break;
        let targets = spawnSquares(rules, s, side);
        if (!targets.length) {
          targets = emptySquares(rules, s).filter(
            (sq) => a.target !== "own_half" || ownHalf(rules, sq, side),
          );
        }
        for (const to of targets) if (ab(undefined, to)) return true;
        break;
      }
      case "swap":
        for (const p of s.pieces) {
          if (!p || p.side !== side || !allowed(g, a, p.type)) continue;
          for (const q of s.pieces) {
            if (!q || q.id === p.id) continue;
            const own = q.side === side;
            if ((a.target === "own_piece") !== own) continue;
            if (
              g.table.pieces[q.type]?.royal &&
              !(Array.isArray(a.pieces) && a.pieces.includes(q.type))
            )
              continue;
            if (ab(p.square, q.square)) return true;
          }
        }
        break;
      case "freeze":
        for (const q of s.pieces) {
          if (q && q.side !== side && allowed(g, a, q.type) && ab(undefined, q.square)) return true;
        }
        break;
      case "shield":
        for (const q of s.pieces) {
          if (q && q.side === side && allowed(g, a, q.type) && ab(undefined, q.square)) return true;
        }
        break;
    }
  }
  return false;
}

/** Does using this ability count as the ply? (double_move never does; undo always does.) */
export function consumesTurn(a: Ability): boolean {
  if (a.kind === "double_move") return false;
  if (a.kind === "undo") return true;
  return a.consumesTurn;
}
