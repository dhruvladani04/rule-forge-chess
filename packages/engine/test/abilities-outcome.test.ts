import { describe, expect, it } from "vitest";
import { initialState, outcome } from "../src/index.js";
import {
  KING,
  ROOK,
  SEED,
  mini,
  moveList,
  pieceAt,
  play,
  presetRules,
  start,
  targets,
} from "./helpers.js";

const ELIM = { win: [{ eliminate: true }] };
const rook = { name: "R", moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };
const step = { name: "S", moves: [{ kind: "leap", vector: [1, 0], symmetry: "all" }] };
const abilityMoves = (
  rules: ReturnType<typeof start>["rules"],
  s: ReturnType<typeof start>["s"],
  id: string,
) => moveList(rules, s).filter((m) => m.startsWith(`@${id}`));

describe("FR-ENG-16: abilities", () => {
  it("FR-ENG-16: teleport moves an own non-royal piece to an empty square and uses the turn", () => {
    const { rules, s } = start(
      mini({
        pieces: { K: KING, R: ROOK },
        abilities: [{ id: "tp", kind: "teleport", target: "own_half" }],
        place: { a1: "K", b1: "R", h8: "k" },
      }),
    );
    const moves = abilityMoves(rules, s, "tp");
    expect(moves.every((m) => m.startsWith("@tp b1>"))).toBe(true); // the royal is excluded by "*"
    expect(moves).toContain("@tp b1>d4");
    expect(moves).not.toContain("@tp b1>d5"); // own half only
    const r = play(rules, s, "@tp b1>d4");
    expect(pieceAt(rules, r.state, "d4")?.type).toBe("R");
    expect(r.state.sideToMove).toBe(1);
    expect(r.state.abilityUses[0].tp).toBe(0);
  });

  it("FR-ENG-16: undo restores the position before the owner's last ply after the opponent replies", () => {
    const rules = presetRules("pocket_amazons");
    const s0 = initialState(rules, SEED);
    expect(abilityMoves(rules, s0, "undo")).toEqual([]);
    const s2 = play(rules, s0, "a2a3", "a5a4").state;
    expect(abilityMoves(rules, s2, "undo")).toEqual(["@undo"]);
    const back = play(rules, s2, "@undo").state;
    expect(Array.from(back.board)).toEqual(Array.from(s0.board));
    expect(back.sideToMove).toBe(0);
    expect(back.abilityUses[0].undo).toBe(0);
  });

  it("FR-ENG-16: swap exchanges an own piece with a non-royal enemy", () => {
    const { rules, s } = start(
      mini({
        pieces: { K: KING, R: ROOK },
        abilities: [{ id: "sw", kind: "swap", target: "enemy_piece" }],
        place: { a1: "K", c3: "R", h8: "k", g6: "r" },
      }),
    );
    // Royals are never swap targets; the swap must not expose the own royal (check enforcement).
    expect(abilityMoves(rules, s, "sw")).toEqual(["@sw c3>g6"]);
    const r = play(rules, s, "@sw c3>g6");
    expect(pieceAt(rules, r.state, "g6")).toMatchObject({ type: "R", side: 0 });
    expect(pieceAt(rules, r.state, "c3")).toMatchObject({ type: "R", side: 1 });
  });

  it("FR-ENG-16: freeze stops the target for its owner's next turn", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook, S: step },
        abilities: [{ id: "fz", kind: "freeze", target: "enemy_piece", params: { turns: 1 } }],
        place: { a1: "R", h8: "r", a8: "s" },
      }),
    );
    const frozen = play(rules, s, "@fz h8").state;
    expect(targets(rules, frozen, "h8")).toEqual([]);
    expect(targets(rules, frozen, "a8").length).toBeGreaterThan(0);
    const later = play(rules, frozen, "a8b8", "a1a2").state;
    expect(targets(rules, later, "h8").length).toBeGreaterThan(0);
  });

  it("FR-ENG-16: shield protects an own piece during the opponent's next turn", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook },
        abilities: [{ id: "sh", kind: "shield", target: "own_piece", params: { turns: 1 } }],
        place: { a1: "R", a8: "r", h1: "R" },
      }),
    );
    const shielded = play(rules, s, "@sh a1").state;
    expect(targets(rules, shielded, "a8")).not.toContain("a1");
  });

  it("FR-ENG-16: double_move gives an extra ply and never consumes the turn; one ability per turn", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook },
        abilities: [
          { id: "dm", kind: "double_move", consumesTurn: true },
          { id: "tp", kind: "teleport" },
        ],
        place: { a1: "R", h8: "r" },
      }),
    );
    const after = play(rules, s, "@dm").state;
    expect(after.sideToMove).toBe(0);
    expect(after.ply).toBe(0);
    expect(abilityMoves(rules, after, "tp")).toEqual([]); // one ability per turn
    const second = play(rules, after, "a1a2").state;
    expect(second.sideToMove).toBe(0);
    expect(play(rules, second, "a2a3").state.sideToMove).toBe(1);
  });

  it("FR-ENG-16: summon places a new piece, preferring the side's spawn tiles", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        board: { tiles: [{ kind: "spawn", at: ["d1"], owner: "white" }] },
        pieces: { R: rook },
        abilities: [{ id: "sm", kind: "summon", params: { piece: "R" } }],
        place: { a1: "R", h8: "r" },
      }),
    );
    expect(abilityMoves(rules, s, "sm")).toEqual(["@sm d1"]);
    expect(pieceAt(rules, play(rules, s, "@sm d1").state, "d1")).toMatchObject({
      type: "R",
      side: 0,
    });
  });

  it("FR-ENG-16: cooldownTurns blocks reuse for that many of the owner's turns", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        draw: { repetition: null },
        pieces: { R: rook },
        abilities: [{ id: "dm", kind: "double_move", uses: 5, cooldownTurns: 1 }],
        place: { a1: "R", h8: "r" },
      }),
    );
    const t1 = play(rules, s, "@dm", "a1a2", "a2a1", "h8h7").state; // White turn 1 used it
    expect(abilityMoves(rules, t1, "dm")).toEqual([]); // White turn 2: cooling down
    const t3 = play(rules, t1, "a1a2", "h7h8").state;
    expect(abilityMoves(rules, t3, "dm")).toEqual(["@dm"]);
  });
});

describe("FR-ENG-17: win conditions", () => {
  it("FR-ENG-17: default checkmate (Fool's mate)", () => {
    const rules = presetRules("classic");
    const s = play(rules, initialState(rules, SEED), "f2f3", "e7e5", "g2g4", "d8h4").state;
    expect(outcome(rules, s)).toEqual({ winner: 1, reason: "checkmate" });
  });
  it("FR-ENG-17: capture_royal, eliminate, capture_count and last_piece_standing", () => {
    const cr = start(
      mini({
        win: [{ capture_royal: true }],
        pieces: { K: KING, R: ROOK },
        place: { a1: "R", a8: "k", h1: "K" },
      }),
    );
    expect(play(cr.rules, cr.s, "a1a8").state.result).toEqual({
      winner: 0,
      reason: "capture_royal",
    });
    const el = start(mini({ ...ELIM, pieces: { R: rook }, place: { a1: "R", a8: "r" } }));
    expect(play(el.rules, el.s, "a1a8").state.result).toEqual({ winner: 0, reason: "eliminate" });
    const cc = start(
      mini({
        win: [{ capture_count: 1 }],
        pieces: { R: rook },
        place: { a1: "R", a8: "r", h8: "r" },
      }),
    );
    expect(play(cc.rules, cc.s, "a1a8").state.result).toEqual({
      winner: 0,
      reason: "capture_count",
    });
    const lp = start(
      mini({
        win: [{ last_piece_standing: "S" }],
        pieces: { R: rook, S: step },
        place: { a1: "R", a8: "s", h8: "r" },
      }),
    );
    expect(play(lp.rules, lp.s, "a1a8").state.result).toEqual({
      winner: 0,
      reason: "last_piece_standing",
    });
  });
  it("FR-ENG-17: reach (far rank and listed squares)", () => {
    const far = start(
      mini({
        win: [{ reach: { piece: "*", zone: "far_rank" } }],
        pieces: { R: rook },
        place: { a1: "R", h7: "r" },
      }),
    );
    expect(play(far.rules, far.s, "a1a8").state.result).toEqual({ winner: 0, reason: "reach" });
    const sq = start(
      mini({
        win: [{ reach: { piece: "R", zone: ["d1"] } }],
        pieces: { R: rook },
        place: { a1: "R", h7: "r" },
      }),
    );
    expect(play(sq.rules, sq.s, "a1d1").state.result).toEqual({ winner: 0, reason: "reach" });
  });
  it("FR-ENG-17: control counts consecutive own turns on the squares (Q16)", () => {
    const { rules, s } = start(
      mini({
        win: [{ control: { squares: ["d4", "e4"], piece: "R", turns: 2 } }],
        pieces: { R: rook },
        place: { a4: "R", h8: "r" },
      }),
    );
    const one = play(rules, s, "a4d4", "h8h7").state;
    expect(one.result).toBeNull();
    expect(play(rules, one, "d4e4").state.result).toEqual({ winner: 0, reason: "control" });
  });
  it("FR-ENG-17: survive wins for the named side once the ply count is reached", () => {
    const { rules, s } = start(
      mini({
        win: [{ survive: { side: "black", plies: 2 } }, { eliminate: true }],
        pieces: { R: rook },
        place: { a1: "R", h8: "r" },
      }),
    );
    expect(play(rules, s, "a1a2", "h8h7").state.result).toEqual({ winner: 1, reason: "survive" });
  });
  it("FR-ENG-17: King of the Hill: king on the centre wins", () => {
    const rules = presetRules("king_of_the_hill");
    const s = play(
      rules,
      initialState(rules, SEED),
      "e2e4",
      "a7a6",
      "e1e2",
      "a6a5",
      "e2e3",
      "a5a4",
      "e3d4",
    ).state;
    expect(s.result).toEqual({ winner: 0, reason: "control" });
  });
});

describe("FR-ENG-18: draw rules", () => {
  it("FR-ENG-18: maxPlies", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        draw: { maxPlies: 20, repetition: null },
        pieces: { R: rook },
        place: { a1: "R", h8: "r" },
      }),
    );
    const moves = Array.from(
      { length: 20 },
      (_, i) => ["a1a2", "h8h7", "a2a1", "h7h8"][i % 4] as string,
    );
    expect(play(rules, s, ...moves).state.result).toEqual({ winner: null, reason: "max_plies" });
  });
  it("FR-ENG-18: repetition compares positionKey (3rd occurrence)", () => {
    const { rules, s } = start(mini({ ...ELIM, pieces: { R: rook }, place: { a1: "R", h8: "r" } }));
    const st = play(rules, s, "a1a2", "h8h7", "a2a1", "h7h8", "a1a2", "h8h7", "a2a1", "h7h8").state;
    expect(st.result).toEqual({ winner: null, reason: "repetition" });
  });
  it("FR-ENG-18: stalemate and noMoves follow draw.stalemate / draw.noMoves", () => {
    const q = {
      name: "Q",
      moves: [
        { kind: "slide", vector: [1, 1], symmetry: "all" },
        { kind: "slide", vector: [1, 0], symmetry: "all" },
      ],
    };
    const lose = start(
      mini({
        draw: { stalemate: "lose" },
        pieces: { K: KING, Q: q },
        place: { a1: "K", c2: "q", h8: "k" },
      }),
    );
    expect(outcome(lose.rules, lose.s)).toEqual({ winner: 1, reason: "stalemate" });
    const nm = start(
      mini({
        ...ELIM,
        draw: { noMoves: "lose" },
        pieces: { W: { name: "W", moves: [] }, R: rook },
        place: { a1: "W", h8: "r" },
      }),
    );
    expect(outcome(nm.rules, nm.s)).toEqual({ winner: 1, reason: "no_moves" });
  });
  it("FR-ENG-17: simultaneous wins go to the mover", () => {
    const { rules, s } = start(
      mini({
        win: [{ capture_count: 1 }, { reach: { piece: "*", zone: ["a8"] } }],
        pieces: { R: rook },
        place: { a1: "R", a8: "r", h1: "r" },
      }),
    );
    // Black already meets capture_count; White's capture on a8 meets both conditions for White too.
    const st = { ...s, captures: [0, 1] as [number, number] };
    expect(play(rules, st, "a1a8").state.result?.winner).toBe(0);
  });
});
