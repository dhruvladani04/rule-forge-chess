import { loadPreset, normalize } from "@rf/spec";
import {
  applyMove,
  compile,
  initialState,
  legalMoves,
  moveToString,
  squareIndex,
  squareName,
  type CompiledRules,
  type GameState,
  type Move,
  type Seed,
} from "../src/index.js";

export const SEED: Seed = [0x12345678, 0x9abcdef0, 0x0fedcba9, 0x87654321];

/** Normalize (via @rf/spec) and compile; throws with the issues if either fails. */
export function rulesOf(input: unknown): CompiledRules {
  const n = normalize(input);
  if (!n.spec) throw new Error(`normalize failed: ${JSON.stringify(n.errors)}`);
  const c = compile(n.spec);
  if (!c.ok) throw new Error(`compile failed: ${JSON.stringify(c.errors)}`);
  return c.value;
}

export const presetRules = (id: string): CompiledRules => {
  const c = compile(loadPreset(id));
  if (!c.ok) throw new Error(JSON.stringify(c.errors));
  return c.value;
};

export function start(input: unknown, seed: Seed = SEED): { rules: CompiledRules; s: GameState } {
  const rules = rulesOf(input);
  return { rules, s: initialState(rules, seed) };
}

/** Legal moves as sorted notation strings. */
export const moveList = (rules: CompiledRules, s: GameState, includeAbilities = true): string[] =>
  legalMoves(rules, s, { includeAbilities })
    .map((m) => moveToString(rules, m))
    .sort();

/** Destination squares of the piece on `from` (piece moves only). */
export function targets(rules: CompiledRules, s: GameState, from: string): string[] {
  const f = squareIndex(from, rules.width);
  return [
    ...new Set(
      legalMoves(rules, s, { includeAbilities: false })
        .filter((m): m is Extract<Move, { kind: "move" }> => m.kind === "move" && m.from === f)
        .map((m) => squareName(m.to, rules.width)),
    ),
  ].sort();
}

export function findMove(rules: CompiledRules, s: GameState, text: string): Move {
  const m = legalMoves(rules, s).find((x) => moveToString(rules, x) === text);
  if (!m) throw new Error(`move ${text} not legal; legal: ${moveList(rules, s).join(" ")}`);
  return m;
}

/** Play moves in notation, validating each. Returns the final state and all events. */
export function play(rules: CompiledRules, s: GameState, ...texts: string[]) {
  let state = s;
  const events = [];
  for (const t of texts) {
    const r = applyMove(rules, state, findMove(rules, state, t));
    state = r.state;
    events.push(...r.events);
  }
  return { state, events };
}

export const pieceAt = (rules: CompiledRules, s: GameState, sq: string) => {
  const id = s.board[squareIndex(sq, rules.width)] ?? -1;
  return id >= 0 ? s.pieces[id] : null;
};

/** Small spec builder: `place` maps squares to piece letters (uppercase White, lowercase Black). */
export function mini(opts: {
  width?: number;
  height?: number;
  pieces: Record<string, unknown>;
  place: Record<string, string>;
  [k: string]: unknown;
}): Record<string, unknown> {
  const { width = 8, height = 8, pieces, place, ...rest } = opts;
  const list = Object.entries(place).map(([at, ch]) => ({
    at,
    piece: ch.toUpperCase(),
    side: ch === ch.toUpperCase() ? "white" : "black",
  }));
  const board = { width, height, ...((rest.board as object | undefined) ?? {}) };
  return { ...rest, board, pieces, setup: { placement: { pieces: list } } };
}

/** FEN board field → placement rows. */
export const fenRows = (fen: string): string[] =>
  fen.split("/").map((r) => r.replace(/\d/g, (d) => ".".repeat(Number(d))));

export const KING = {
  name: "King",
  royal: true,
  moves: [
    { kind: "leap", vector: [1, 0], symmetry: "all" },
    { kind: "leap", vector: [1, 1], symmetry: "all" },
  ],
};
export const ROOK = { name: "Rook", moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };
export const BISHOP = {
  name: "Bishop",
  moves: [{ kind: "slide", vector: [1, 1], symmetry: "all" }],
};
export const KNIGHT = {
  name: "Knight",
  moves: [{ kind: "leap", vector: [1, 2], symmetry: "all" }],
};
export const QUEEN = {
  name: "Queen",
  moves: [
    { kind: "slide", vector: [1, 0], symmetry: "all" },
    { kind: "slide", vector: [1, 1], symmetry: "all" },
  ],
};
