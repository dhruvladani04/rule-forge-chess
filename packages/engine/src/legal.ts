import { consumesTurn, genAbilities } from "./abilities.js";
import { applyInternal } from "./apply.js";
import { royalsCapturable } from "./attack.js";
import { tableFor } from "./board.js";
import { genPieceMoves, type GenCtx } from "./movegen.js";
import { moveKey } from "./notation.js";
import { genCastling } from "./special.js";
import type { CompiledRules, GameEvent, GameState, Move } from "./types.js";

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

/** mustCapture (05): when a legal capture exists, only captures and turn-free abilities stay. */
function filterMustCapture<T>(rules: CompiledRules, items: T[], moveOf: (x: T) => Move): T[] {
  if (!rules.spec.turn.mustCapture) return items;
  const isCapture = (m: Move) => m.kind === "move" && m.captures.length > 0;
  if (!items.some((x) => isCapture(moveOf(x)))) return items;
  return items.filter((x) => {
    const m = moveOf(x);
    if (m.kind === "move") return m.captures.length > 0;
    if (m.kind === "ability") {
      const a = rules.abilityById.get(m.ability);
      return a !== undefined && !consumesTurn(a);
    }
    return false;
  });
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
  return filterMustCapture(rules, moves, (m) => m);
}

/**
 * Would the mover's royal be capturable after playing `move` into `after`? (05 §Check enforcement)
 * For lazy legality in search: apply a pseudo move, then ask this. Undo is always legal; a pass is
 * judged on the unchanged board.
 */
export function exposesRoyal(
  rules: CompiledRules,
  s: GameState,
  move: Move,
  after: GameState,
): boolean {
  if (!tableFor(rules, s.phase).checkEnforced) return false;
  if (move.kind === "ability" && rules.abilityById.get(move.ability)?.kind === "undo") return false;
  return royalsCapturable(rules, move.kind === "pass" ? s : after, s.sideToMove);
}

/**
 * Legal moves together with the state each one leads to (full pipeline, trusted). Same move set as
 * legalMoves, but every move is applied once instead of twice; used by search (08) and validation.
 * `capturesOnly` keeps only capturing piece moves (quiescence search).
 */
export function legalMovesWithStates(
  rules: CompiledRules,
  s: GameState,
  opts: { includeAbilities?: boolean; capturesOnly?: boolean } = {},
): { move: Move; state: GameState; events: GameEvent[] }[] {
  if (s.result) return [];
  const out: { move: Move; state: GameState; events: GameEvent[] }[] = [];
  let pseudo = pseudoMoves(rules, s, opts.includeAbilities !== false && !opts.capturesOnly);
  if (opts.capturesOnly) pseudo = pseudo.filter((m) => m.kind === "move" && m.captures.length > 0);
  for (const move of pseudo) {
    const r = applyInternal(rules, s, move, "full");
    if (exposesRoyal(rules, s, move, r.state)) continue;
    out.push({ move, state: r.state, events: r.events });
  }
  return opts.capturesOnly ? out : filterMustCapture(rules, out, (x) => x.move);
}

/** The rule table (pieces, static rules, win list) of the state's active phase. */
export const activeTable = (rules: CompiledRules, s: GameState) => tableFor(rules, s.phase);
