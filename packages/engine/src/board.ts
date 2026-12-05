import type {
  CompiledRules,
  GameEvent,
  GameState,
  PieceInstance,
  RuleTable,
  Side,
} from "./types.js";
import { xorPiece, xorTileBits } from "./zobrist.js";

/** Why a piece left the board; drives on_piece_lost (04). */
export type LossCause = "capture" | "hazard" | "effect";
export interface LossRecord {
  type: string;
  side: Side;
  home: number;
  cause: LossCause;
  plyBefore: number;
}

/**
 * A mutable working copy for one applyMove call. Every board write goes through these helpers so
 * the incremental Zobrist key (boardKey) stays exact.
 */
export interface Work {
  rules: CompiledRules;
  w: GameState;
  side: Side;
  events: GameEvent[];
  losses: LossRecord[];
  copied: Set<number>;
}

export const tableFor = (rules: CompiledRules, phase: string | null): RuleTable =>
  (phase !== null ? rules.phases.get(phase) : undefined) ?? rules.base;

const castleBit = (rules: CompiledRules, p: PieceInstance) =>
  !p.moved && rules.castlers.has(p.type);

/** Writable copy of a piece (copy-on-write within one apply). */
export function mutable(k: Work, id: number): PieceInstance {
  const p = k.w.pieces[id];
  if (!p) throw new Error(`piece ${id} is gone`);
  if (k.copied.has(id)) return p;
  const copy = { ...p, tags: p.tags };
  k.w.pieces[id] = copy;
  k.copied.add(id);
  return copy;
}

/** Take the piece off its square (board + key). The piece stays in `pieces`. */
export function lift(k: Work, sq: number): number {
  const id = k.w.board[sq] ?? -1;
  if (id < 0) return -1;
  const p = k.w.pieces[id];
  if (p) xorPiece(k.rules, k.w.boardKey, p.type, p.side, sq, castleBit(k.rules, p));
  k.w.board[sq] = -1;
  return id;
}

/** Put a piece on a square (board + key + piece.square). */
export function place(k: Work, sq: number, id: number): void {
  const p = mutable(k, id);
  p.square = sq;
  k.w.board[sq] = id;
  xorPiece(k.rules, k.w.boardKey, p.type, p.side, sq, castleBit(k.rules, p));
}

/** Change a piece in place (type, moved, ...) keeping the key exact. */
export function changePiece(k: Work, id: number, change: (p: PieceInstance) => void): void {
  const p = k.w.pieces[id];
  if (!p) return;
  const sq = p.square;
  lift(k, sq);
  change(mutable(k, id));
  place(k, sq, id);
}

export function removePiece(k: Work, id: number, cause: LossCause, plyBefore: number): void {
  const p = k.w.pieces[id];
  if (!p) return;
  if (k.w.board[p.square] === id) lift(k, p.square);
  k.w.pieces[id] = null;
  k.losses.push({ type: p.type, side: p.side, home: p.home, cause, plyBefore });
}

export function createPiece(k: Work, type: string, side: Side, sq: number): number {
  const id = k.w.pieces.length;
  const tags = [...(k.rules.spec.pieces[type]?.tags ?? [])];
  k.w.pieces.push({ id, type, side, square: sq, moved: false, home: sq, tags });
  k.copied.add(id);
  k.w.board[sq] = id;
  xorPiece(k.rules, k.w.boardKey, type, side, sq, k.rules.castlers.has(type));
  return id;
}

export function setTiles(k: Work, sq: number, bits: number): void {
  const old = k.w.tiles[sq] ?? 0;
  if (old === bits) return;
  xorTileBits(k.rules, k.w.boardKey, sq, old ^ bits);
  k.w.tiles[sq] = bits;
}

/** A fresh working copy of `s`. Arrays and records are copied; pieces are copy-on-write. */
export function workOn(rules: CompiledRules, s: GameState): Work {
  const w: GameState = {
    ...s,
    board: s.board.slice(),
    tiles: s.tiles.slice(),
    pieces: s.pieces.slice(),
    abilityUses: [{ ...s.abilityUses[0] }, { ...s.abilityUses[1] }],
    cooldowns: [{ ...s.cooldowns[0] }, { ...s.cooldowns[1] }],
    pendingRespawns: s.pendingRespawns.slice(),
    deferredLosses: [],
    captures: [s.captures[0], s.captures[1]],
    controlCounters: [s.controlCounters[0].slice(), s.controlCounters[1].slice()],
    triggerCounts: { ...s.triggerCounts },
    boardKey: [s.boardKey[0], s.boardKey[1]],
    rng: [s.rng[0], s.rng[1], s.rng[2], s.rng[3]],
    statuses: { frozen: s.statuses.frozen.slice(), shielded: s.statuses.shielded.slice() },
    result: null,
  };
  return { rules, w, side: s.sideToMove, events: [], losses: [], copied: new Set() };
}
