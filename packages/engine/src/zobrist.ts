import { nextU32, seedRng } from "./rng.js";
import type { CompiledRules, GameState, Zobrist } from "./types.js";

// Fixed key seed, independent of the game seed: keys depend only on the board geometry and types.
const KEY_SEED: [number, number, number, number] = [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0x85a308d3];
const TILE_BITS = 8;

export function makeZobrist(size: number, typeCount: number, phaseCount: number): Zobrist {
  const rng = seedRng(KEY_SEED);
  const fill = (n: number) => {
    const a = new Uint32Array(n * 2);
    for (let i = 0; i < a.length; i++) a[i] = nextU32(rng);
    return a;
  };
  return {
    piece: fill(typeCount * 2 * size),
    castle: fill(size),
    tile: fill(TILE_BITS * size),
    ep: fill(size),
    side: fill(2),
    movesLeft: fill(5),
    phase: fill(phaseCount + 1),
  };
}

/** XOR the key of one piece (type, side, square, castling eligibility) into `key`. */
export function xorPiece(
  rules: CompiledRules,
  key: [number, number],
  type: string,
  side: number,
  sq: number,
  unmovedCastler: boolean,
): void {
  const z = rules.zobrist;
  const ti = rules.typeIndex.get(type) ?? 0;
  const k = ((ti * 2 + side) * rules.size + sq) * 2;
  key[0] = (key[0] ^ (z.piece[k] ?? 0)) >>> 0;
  key[1] = (key[1] ^ (z.piece[k + 1] ?? 0)) >>> 0;
  if (unmovedCastler) {
    key[0] = (key[0] ^ (z.castle[sq * 2] ?? 0)) >>> 0;
    key[1] = (key[1] ^ (z.castle[sq * 2 + 1] ?? 0)) >>> 0;
  }
}

export function xorTileBits(
  rules: CompiledRules,
  key: [number, number],
  sq: number,
  bits: number,
): void {
  const z = rules.zobrist;
  for (let b = 0; b < TILE_BITS; b++) {
    if (bits & (1 << b)) {
      const k = (b * rules.size + sq) * 2;
      key[0] = (key[0] ^ (z.tile[k] ?? 0)) >>> 0;
      key[1] = (key[1] ^ (z.tile[k + 1] ?? 0)) >>> 0;
    }
  }
}

/** Full recomputation of the board part of the key (pieces + tiles). Used at setup and by invariants. */
export function computeBoardKey(
  rules: CompiledRules,
  s: Pick<GameState, "pieces" | "tiles">,
): [number, number] {
  const key: [number, number] = [0, 0];
  for (const p of s.pieces) {
    if (p) xorPiece(rules, key, p.type, p.side, p.square, !p.moved && rules.castlers.has(p.type));
  }
  for (let sq = 0; sq < rules.size; sq++) {
    const bits = s.tiles[sq] ?? 0;
    if (bits) xorTileBits(rules, key, sq, bits);
  }
  return key;
}

/** Position key = board key combined with side to move, moves left, en-passant square and phase. */
export function combineKey(
  rules: CompiledRules,
  s: GameState,
  boardKey: [number, number] = s.boardKey,
): [number, number] {
  const z = rules.zobrist;
  let hi = boardKey[0] ^ (z.side[s.sideToMove * 2] ?? 0);
  let lo = boardKey[1] ^ (z.side[s.sideToMove * 2 + 1] ?? 0);
  const ml = Math.min(4, Math.max(0, s.movesLeftInTurn));
  hi ^= z.movesLeft[ml * 2] ?? 0;
  lo ^= z.movesLeft[ml * 2 + 1] ?? 0;
  if (s.epSquare >= 0) {
    hi ^= z.ep[s.epSquare * 2] ?? 0;
    lo ^= z.ep[s.epSquare * 2 + 1] ?? 0;
  }
  const pi = s.phase === null ? 0 : (rules.phaseIndex.get(s.phase) ?? 0) + 1;
  hi ^= z.phase[pi * 2] ?? 0;
  lo ^= z.phase[pi * 2 + 1] ?? 0;
  return [hi >>> 0, lo >>> 0];
}

export const keyHex = (k: [number, number]) =>
  k[0].toString(16).padStart(8, "0") + k[1].toString(16).padStart(8, "0");
