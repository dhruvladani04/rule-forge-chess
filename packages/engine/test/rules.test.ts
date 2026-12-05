import { describe, expect, it } from "vitest";
import { inCheck, legalMoves, moveToString, outcome } from "../src/index.js";
import {
  KING,
  ROOK,
  findMove,
  mini,
  moveList,
  pieceAt,
  play,
  presetRules,
  start,
  targets,
} from "./helpers.js";
import { initialState } from "../src/index.js";
import { SEED } from "./helpers.js";

const PAWN = {
  name: "Pawn",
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
};

describe("FR-ENG-8: promotion", () => {
  it("FR-ENG-8: reaching the far rank offers one move per target (mandatory)", () => {
    const { rules, s } = start(
      mini({
        pieces: { K: KING, P: PAWN, Q: { name: "Q", moves: [] }, N: { name: "N", moves: [] } },
        rules: [{ type: "promotion", pieces: ["P"], to: ["Q", "N"] }],
        place: { a7: "P", e1: "K", e8: "k" },
      }),
    );
    expect(moveList(rules, s).filter((m) => m.startsWith("a7"))).toEqual(["a7a8=N", "a7a8=Q"]);
  });

  it("FR-ENG-8: promotion zone tiles count only for their owner (Q19)", () => {
    const spec = mini({
      board: {
        tiles: [
          { kind: "promotion_zone", at: ["b4"], owner: "white" },
          { kind: "promotion_zone", at: ["g5"], owner: "black" },
        ],
      },
      pieces: { K: KING, P: PAWN, Q: { name: "Q", moves: [] } },
      rules: [{ type: "promotion", pieces: ["P"], to: ["Q"], zone: "tiles" }],
      place: { b3: "P", g6: "p", h3: "P", e1: "K", e8: "k" },
    });
    const { rules, s } = start(spec);
    expect(moveList(rules, s)).toContain("b3b4=Q");
    expect(moveList(rules, s)).toContain("h3h4");
    const after = play(rules, s, "h3h4").state;
    expect(moveList(rules, after)).toContain("g6g5=Q");
  });

  it("FR-ENG-8: canPromote false opts a piece out", () => {
    const { rules, s } = start(
      mini({
        pieces: { K: KING, P: { ...PAWN, canPromote: false }, Q: { name: "Q", moves: [] } },
        rules: [{ type: "promotion", pieces: ["P"], to: ["Q"] }],
        place: { a7: "P", e1: "K", e8: "k" },
      }),
    );
    expect(moveList(rules, s)).toContain("a7a8");
  });
});

describe("FR-ENG-9: castling", () => {
  const base = (place: Record<string, string>) =>
    start(
      mini({
        pieces: { K: KING, R: ROOK },
        rules: [{ type: "castling", royal: "K", partner: "R" }],
        place,
      }),
    );
  it("FR-ENG-9: both sides when the path is clear; the partner lands on the crossed square", () => {
    const { rules, s } = base({ e1: "K", a1: "R", h1: "R", e8: "k" });
    expect(targets(rules, s, "e1")).toEqual(expect.arrayContaining(["c1", "g1"]));
    const after = play(rules, s, "e1g1").state;
    expect(pieceAt(rules, after, "f1")?.type).toBe("R");
    expect(pieceAt(rules, after, "g1")?.type).toBe("K");
  });
  it("FR-ENG-9: not after the royal or partner has moved", () => {
    const { rules, s } = base({ e1: "K", h1: "R", e8: "k" });
    const after = play(rules, s, "h1h2", "e8d8", "h2h1", "d8e8").state;
    expect(targets(rules, after, "e1")).not.toContain("g1");
  });
  it("FR-ENG-9: not out of, through or into check", () => {
    const through = base({ e1: "K", h1: "R", f8: "r", a8: "k" });
    expect(targets(through.rules, through.s, "e1")).not.toContain("g1");
    const into = base({ e1: "K", h1: "R", g8: "r", a8: "k" });
    expect(targets(into.rules, into.s, "e1")).not.toContain("g1");
    const outOf = base({ e1: "K", h1: "R", e8: "r", a8: "k" });
    expect(targets(outOf.rules, outOf.s, "e1")).not.toContain("g1");
  });
});

describe("FR-ENG-10: en passant", () => {
  const spec = mini({
    pieces: { K: KING, P: PAWN },
    rules: [{ type: "en_passant", pieces: ["P"] }],
    place: { e2: "P", d4: "p", a1: "K", h8: "k", a7: "p" },
  });
  it("FR-ENG-10: available for exactly one ply after a double step", () => {
    const { rules, s } = start(spec);
    const after = play(rules, s, "e2e4").state;
    const ep = findMove(rules, after, "d4e3");
    expect(ep.kind === "move" && ep.enPassant).toBe(true);
    const taken = play(rules, after, "d4e3").state;
    expect(pieceAt(rules, taken, "e4")).toBeNull();
    const later = play(rules, after, "a7a6", "a1a2").state;
    expect(moveList(rules, later)).not.toContain("d4e3");
  });
});

describe("FR-ENG-11: check enforcement", () => {
  it("FR-ENG-11: moves that leave the royal capturable are illegal", () => {
    const { rules, s } = start(
      mini({ pieces: { K: KING, R: ROOK }, place: { e1: "K", e2: "R", e8: "r", a8: "k" } }),
    );
    expect(targets(rules, s, "e2").every((t) => t.startsWith("e"))).toBe(true);
  });
  it("FR-ENG-11: with several royals any capturable royal is check (Q14)", () => {
    const { rules, s } = start(
      mini({ pieces: { K: KING, R: ROOK }, place: { a1: "K", h1: "K", h8: "r", a8: "k" } }),
    );
    expect(inCheck(rules, s)).toBe(true);
    for (const m of legalMoves(rules, s)) {
      const t = moveToString(rules, m);
      expect(t.startsWith("h1") || t.endsWith("h8")).toBe(true);
    }
  });
  it("FR-ENG-11: checkmate and stalemate from outcome()", () => {
    // White king a1 in check from the a8 rook, the b8 rook covers the b-file: mate.
    const mate = start(
      mini({ pieces: { K: KING, R: ROOK }, place: { a1: "K", a8: "r", b8: "r", h8: "k" } }),
    );
    expect(inCheck(mate.rules, mate.s)).toBe(true);
    expect(outcome(mate.rules, mate.s)).toEqual({ winner: 1, reason: "checkmate" });
    const stale = start(
      mini({
        pieces: {
          K: KING,
          Q: {
            name: "Q",
            moves: [
              { kind: "slide", vector: [1, 1], symmetry: "all" },
              { kind: "slide", vector: [1, 0], symmetry: "all" },
            ],
          },
        },
        place: { a1: "K", c2: "q", h8: "k" },
      }),
    );
    expect(outcome(stale.rules, stale.s)).toEqual({ winner: null, reason: "stalemate" });
  });
  it("FR-ENG-11: with multi-ply turns a ply that gives check ends the turn", () => {
    const { rules, s } = start(
      mini({
        pieces: { K: KING, R: ROOK },
        turn: { movesPerTurn: 2 },
        place: { a1: "K", h2: "R", e8: "k" },
      }),
    );
    const quiet = play(rules, s, "a1b1").state;
    expect(quiet.sideToMove).toBe(0);
    const check = play(rules, quiet, "h2h8").state;
    expect(check.sideToMove).toBe(1);
    expect(check.movesLeftInTurn).toBe(2);
  });
  it("FR-ENG-11 (regression): check legality judges replies with the next ply number", () => {
    // Black's rook only captures on even plies. Black's reply to White's ply 1 is ply 2 (even),
    // so the white king may not step onto rank 2. A stale ply count once allowed it.
    const parityRook = {
      name: "PR",
      moves: [
        {
          kind: "slide",
          vector: [1, 0],
          symmetry: "x",
          mode: "capture",
          conditions: [{ ply_parity: "even" }],
        },
      ],
    };
    const { rules, s } = start(
      mini({ pieces: { K: KING, Q: parityRook }, place: { e1: "K", a2: "q", h8: "k" } }),
    );
    expect(targets(rules, s, "e1")).toEqual(["d1", "f1"]);
  });

  it("FR-ENG-11: the classic start has 20 legal moves and no check", () => {
    const rules = presetRules("classic");
    const s = initialState(rules, SEED);
    expect(legalMoves(rules, s)).toHaveLength(20);
    expect(inCheck(rules, s)).toBe(false);
  });
});
