import type { RuleSpecInput } from "../schema/ruleSpec.js";

type Pieces = NonNullable<RuleSpecInput["pieces"]>;

/** The standard pieces in v1 atoms. Shared by every preset built on classic chess. */
export const STANDARD_PIECES = {
  P: {
    name: "Pawn",
    value: 1,
    moves: [
      { kind: "leap", vector: [0, 1], mode: "move" },
      {
        kind: "leap",
        vector: [0, 2],
        mode: "move",
        pathClear: true,
        conditions: [{ first_move: true }],
      },
      { kind: "leap", vector: [1, 1], symmetry: "x", mode: "capture" },
    ],
  },
  N: { name: "Knight", value: 3, moves: [{ kind: "leap", vector: [1, 2], symmetry: "all" }] },
  B: { name: "Bishop", value: 3.2, moves: [{ kind: "slide", vector: [1, 1], symmetry: "all" }] },
  R: { name: "Rook", value: 5, moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] },
  Q: {
    name: "Queen",
    value: 9,
    moves: [
      { kind: "slide", vector: [1, 0], symmetry: "all" },
      { kind: "slide", vector: [1, 1], symmetry: "all" },
    ],
  },
  K: {
    name: "King",
    royal: true,
    moves: [
      { kind: "leap", vector: [1, 0], symmetry: "all" },
      { kind: "leap", vector: [1, 1], symmetry: "all" },
    ],
  },
} satisfies Pieces;

export const CLASSIC_ROWS = [
  "rnbqkbnr",
  "pppppppp",
  "........",
  "........",
  "........",
  "........",
  "PPPPPPPP",
  "RNBQKBNR",
];

/** v1 Classic: checkmate (win omitted → default), castling, en passant, promotion. */
export function classic() {
  return {
    specVersion: 1,
    meta: {
      name: "Classic Chess",
      description: "Standard chess: checkmate to win, with castling, en passant and promotion.",
      tags: ["classic"],
      theme: "classic",
    },
    board: { width: 8, height: 8 },
    pieces: STANDARD_PIECES,
    setup: { placement: CLASSIC_ROWS },
    rules: [
      { type: "promotion", pieces: ["P"], to: ["Q", "R", "B", "N"] },
      { type: "check", enforce: true },
      { type: "castling", royal: "K", partner: "R" },
      { type: "en_passant", pieces: ["P"] },
    ],
    draw: { maxPlies: 300, repetition: 3 },
  } satisfies RuleSpecInput;
}
