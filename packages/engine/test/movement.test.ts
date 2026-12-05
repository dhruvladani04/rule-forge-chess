import { describe, expect, it } from "vitest";
import { mini, start, targets } from "./helpers.js";

const ELIM = { win: [{ eliminate: true }] };
const piece = (moves: unknown[], extra: Record<string, unknown> = {}) => ({
  name: "X",
  moves,
  ...extra,
});

describe("FR-ENG-2: leap atoms", () => {
  it("FR-ENG-2: a (1,2) leaper with symmetry all has 8 targets from the centre", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { N: piece([{ kind: "leap", vector: [1, 2], symmetry: "all" }]) },
        place: { d4: "N", h8: "n" },
      }),
    );
    expect(targets(rules, s, "d4")).toEqual(["b3", "b5", "c2", "c6", "e2", "e6", "f3", "f5"]);
  });

  it("FR-ENG-2: pathClear makes a lame leaper: a piece in between blocks the (0,2) leap", () => {
    const lame = piece([{ kind: "leap", vector: [0, 2], pathClear: true, mode: "move" }]);
    const free = piece([{ kind: "leap", vector: [0, 2], mode: "move" }]);
    const a = start(mini({ ...ELIM, pieces: { L: lame }, place: { d4: "L", d5: "L", h8: "l" } }));
    expect(targets(a.rules, a.s, "d4")).toEqual([]);
    const b = start(mini({ ...ELIM, pieces: { L: free }, place: { d4: "L", d5: "L", h8: "l" } }));
    expect(targets(b.rules, b.s, "d4")).toEqual(["d6"]);
  });

  it("FR-ENG-2: a leap cannot land on a wall or capture a friend", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        board: { tiles: [{ kind: "wall", at: ["d5"] }] },
        pieces: { K: piece([{ kind: "leap", vector: [0, 1], symmetry: "y" }]) },
        place: { d4: "K", d3: "K", h8: "k" },
      }),
    );
    expect(targets(rules, s, "d4")).toEqual([]);
  });
});

describe("FR-ENG-3: slide atoms", () => {
  const rook = (extra: Record<string, unknown> = {}) =>
    piece([{ kind: "slide", vector: [1, 0], symmetry: "all", ...extra }]);
  it("FR-ENG-3: range caps the distance", () => {
    const { rules, s } = start(
      mini({ ...ELIM, pieces: { R: rook({ range: 2 }) }, place: { a1: "R", h8: "r" } }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a2", "a3", "b1", "c1"]);
  });
  it("FR-ENG-3: a slide stops at the first piece, capturing an enemy", () => {
    const { rules, s } = start(
      mini({ ...ELIM, pieces: { R: rook() }, place: { a1: "R", a3: "r", c1: "R", h8: "r" } }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a2", "a3", "b1"]);
  });
  it("FR-ENG-3: jump passes over pieces and walls (prototype semantics)", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        width: 5,
        height: 5,
        board: { tiles: [{ kind: "wall", at: ["a3"] }] },
        pieces: { R: piece([{ kind: "slide", vector: [0, 1], jump: true }]) },
        place: { a1: "R", a2: "R", a4: "r", e5: "r" },
      }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a4", "a5"]);
  });
  it("FR-ENG-3: walls block sliding", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        board: { tiles: [{ kind: "wall", at: ["a3"] }] },
        pieces: { R: piece([{ kind: "slide", vector: [0, 1] }]) },
        place: { a1: "R", h8: "r" },
      }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a2"]);
  });
});

describe("FR-ENG-4: hop atoms (exactly one screen)", () => {
  const cannon = piece([
    { kind: "slide", vector: [0, 1], mode: "move" },
    { kind: "hop", vector: [0, 1], mode: "capture" },
  ]);
  it("FR-ENG-4: hop captures the first enemy beyond exactly one screen", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { C: cannon, P: piece([]) },
        place: { a1: "C", a3: "P", a6: "p", h8: "p" },
      }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a2", "a6"]);
  });
  it("FR-ENG-4: with two pieces in between, the hop takes the piece right after the first screen only", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { C: cannon, P: piece([]) },
        place: { a1: "C", a3: "P", a4: "P", a6: "p", h8: "p" },
      }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a2"]);
  });
  it("FR-ENG-4: walls are not screens and block the hop", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        board: { tiles: [{ kind: "wall", at: ["a3"] }] },
        pieces: { C: piece([{ kind: "hop", vector: [0, 1] }]) },
        place: { a1: "C", a5: "c", h8: "c" },
      }),
    );
    expect(targets(rules, s, "a1")).toEqual([]);
  });
  it("FR-ENG-4: a moving hop may stop on any empty square beyond the screen up to the next piece", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { G: piece([{ kind: "hop", vector: [0, 1], mode: "move" }]) },
        place: { a1: "G", a2: "G", a5: "g", h8: "g" },
      }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a3", "a4"]);
  });
});

describe("FR-ENG-5: atom conditions", () => {
  const cond = (conditions: unknown[]) =>
    piece([{ kind: "leap", vector: [0, 1], mode: "move", conditions }]);
  it("FR-ENG-5: first_move only before the piece has moved", async () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: {
          P: piece([
            { kind: "leap", vector: [0, 2], mode: "move", conditions: [{ first_move: true }] },
            { kind: "leap", vector: [0, 1], mode: "move" },
          ]),
        },
        place: { a2: "P", h8: "p", h7: "p" },
      }),
    );
    expect(targets(rules, s, "a2")).toEqual(["a3", "a4"]);
    const { play } = await import("./helpers.js");
    const after = play(rules, s, "a2a3", "h7h6").state;
    expect(targets(rules, after, "a3")).toEqual(["a4"]);
  });
  it("FR-ENG-5: on_rank is owner-relative (Q17)", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { P: cond([{ on_rank: 2 }]) },
        place: { b2: "P", c3: "P", h8: "p" },
      }),
    );
    expect(targets(rules, s, "b2")).toEqual(["b3"]);
    expect(targets(rules, s, "c3")).toEqual([]);
  });
  it("FR-ENG-5: ply_parity, min_ply, has_tag, on_tile, adjacent_friend and not", () => {
    const pieces = {
      O: cond([{ ply_parity: "odd" }]),
      E: cond([{ ply_parity: "even" }]),
      M: cond([{ min_ply: 1 }]),
      T: { ...cond([{ has_tag: "brave" }]), tags: ["brave"] },
      S: cond([{ on_tile: "slow" }]),
      A: cond([{ adjacent_friend: "*" }]),
      N: cond([{ not: { adjacent_friend: "*" } }]),
    };
    const { rules, s } = start(
      mini({
        ...ELIM,
        board: { tiles: [{ kind: "slow", at: ["e2"] }] },
        pieces,
        place: { a2: "O", b2: "E", c2: "M", d2: "T", e2: "S", g2: "A", h2: "A", a5: "N", h8: "o" },
      }),
    );
    expect(targets(rules, s, "a2")).toEqual(["a3"]); // ply 1 is odd
    expect(targets(rules, s, "b2")).toEqual([]);
    expect(targets(rules, s, "c2")).toEqual([]); // no plies played yet
    expect(targets(rules, s, "d2")).toEqual(["d3"]);
    expect(targets(rules, s, "e2")).toEqual(["e3"]);
    expect(targets(rules, s, "g2")).toEqual(["g3"]);
    expect(targets(rules, s, "a5")).toEqual(["a6"]);
  });
});

describe("FR-ENG-6: capture styles", () => {
  it("FR-ENG-6: jump_over captures the jumped enemy and lands beyond it", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: {
          C: piece([
            {
              kind: "leap",
              vector: [2, 2],
              symmetry: "all",
              captureStyle: "jump_over",
              mode: "capture",
            },
          ]),
        },
        place: { c3: "C", d4: "c", h8: "c" },
      }),
    );
    expect(targets(rules, s, "c3")).toEqual(["e5"]);
  });
  it("FR-ENG-6: withdraw captures the enemy directly behind when moving away", async () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: {
          W: piece([{ kind: "slide", vector: [1, 0], symmetry: "all", captureStyle: "withdraw" }]),
        },
        place: { d4: "W", c4: "w", h8: "w" },
      }),
    );
    const { findMove } = await import("./helpers.js");
    const m = findMove(rules, s, "d4f4");
    expect(m.kind === "move" && m.captures).toEqual([26]); // c4
    expect(targets(rules, s, "d4")).not.toContain("c4");
  });
  it("FR-ENG-6: captureStyle none never captures", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { N: piece([{ kind: "slide", vector: [0, 1], captureStyle: "none" }]) },
        place: { a1: "N", a3: "n", h8: "n" },
      }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a2"]);
  });
});

describe("FR-ENG-7: immunity", () => {
  const rook = piece([{ kind: "slide", vector: [1, 0], symmetry: "all" }]);
  it("FR-ENG-7: capturedBy lists the types that cannot capture the piece (Q20)", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: {
          R: rook,
          B: piece([{ kind: "slide", vector: [1, 0], symmetry: "all" }]),
          W: { ...piece([]), immune: { capturedBy: ["R"] } },
        },
        place: { a1: "R", h1: "B", a5: "w", h5: "w" },
      }),
    );
    expect(targets(rules, s, "a1")).not.toContain("a5");
    expect(targets(rules, s, "h1")).toContain("h5");
  });
  it("FR-ENG-7: onTiles and shield tiles protect the piece", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        board: {
          tiles: [
            { kind: "slow", at: ["a5"] },
            { kind: "shield", at: ["c5"] },
          ],
        },
        pieces: { R: rook, W: { ...piece([]), immune: { onTiles: ["slow"] } }, P: piece([]) },
        place: { a1: "R", c1: "R", a5: "w", c5: "p", h8: "p" },
      }),
    );
    expect(targets(rules, s, "a1")).not.toContain("a5");
    expect(targets(rules, s, "c1")).not.toContain("c5");
  });
});
