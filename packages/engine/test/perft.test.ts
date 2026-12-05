import { describe, expect, it } from "vitest";
import { initialState, perft } from "../src/index.js";
import {
  BISHOP,
  KING,
  KNIGHT,
  QUEEN,
  ROOK,
  SEED,
  fenRows,
  presetRules,
  rulesOf,
} from "./helpers.js";

// Standard chess with the pawn double step tied to rank 2 (not first_move), so FEN positions whose
// pawns have already moved behave exactly as in chess.
const PAWN = {
  name: "Pawn",
  moves: [
    { kind: "leap", vector: [0, 1], mode: "move" },
    { kind: "leap", vector: [0, 2], mode: "move", pathClear: true, conditions: [{ on_rank: 2 }] },
    { kind: "leap", vector: [1, 1], symmetry: "x", mode: "capture" },
  ],
};
const chessFrom = (fen: string, castling = true) =>
  rulesOf({
    board: { width: 8, height: 8 },
    pieces: { K: KING, Q: QUEEN, R: ROOK, B: BISHOP, N: KNIGHT, P: PAWN },
    setup: { placement: fenRows(fen) },
    rules: [
      { type: "promotion", pieces: ["P"], to: ["Q", "R", "B", "N"] },
      { type: "check", enforce: true },
      ...(castling ? [{ type: "castling", royal: "K", partner: "R" }] : []),
      { type: "en_passant", pieces: ["P"] },
    ],
  });

describe("FR-ENG-25: perft", () => {
  const classic = presetRules("classic");
  const s0 = initialState(classic, SEED);
  it("FR-ENG-25: classic perft d1 = 20", () => expect(perft(classic, s0, 1)).toBe(20));
  it("FR-ENG-25: classic perft d2 = 400", () => expect(perft(classic, s0, 2)).toBe(400));
  it("FR-ENG-25: classic perft d3 = 8,902", () => expect(perft(classic, s0, 3)).toBe(8902));
  it("FR-ENG-25: classic perft d4 = 197,281", () => expect(perft(classic, s0, 4)).toBe(197281));

  it("FR-ENG-9/10/11/25: Kiwipete (castling, en passant, promotion, checks) d1-d3 = 48 / 2,039 / 97,862", () => {
    const r = chessFrom("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R");
    const s = initialState(r, SEED);
    expect([1, 2, 3].map((d) => perft(r, s, d))).toEqual([48, 2039, 97862]);
  });

  it("FR-ENG-10/11/25: CPW position 3 (en passant, discovered checks) d1-d4 = 14 / 191 / 2,812 / 43,238", () => {
    const r = chessFrom("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8", false);
    const s = initialState(r, SEED);
    expect([1, 2, 3, 4].map((d) => perft(r, s, d))).toEqual([14, 191, 2812, 43238]);
  });

  it("FR-ENG-8/25: CPW position 5 (promotions) d1-d3 = 44 / 1,486 / 62,379", () => {
    const r = chessFrom("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R");
    const s = initialState(r, SEED);
    expect([1, 2, 3].map((d) => perft(r, s, d))).toEqual([44, 1486, 62379]);
  });
});
