import { describe, expect, it } from "vitest";
import { TILE, initialState, legalMoves, squareIndex, type GameEvent } from "../src/index.js";
import { SEED, mini, pieceAt, play, presetRules, start, targets } from "./helpers.js";

const ELIM = { win: [{ eliminate: true }] };
const rook = { name: "R", value: 5, moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };
const pawn = { name: "P", value: 1, moves: [{ kind: "leap", vector: [0, 1], mode: "move" }] };
const SHUFFLE = ["a1a2", "h8h7", "a2a1", "h7h8"];
const shuffle = (n: number) => Array.from({ length: n }, (_, i) => SHUFFLE[i % 4] as string);
const messages = (events: GameEvent[]) =>
  events.filter((e) => e.type === "message").map((e) => (e as { text: string }).text);
const msg = (text: string) => ({ message: { text } });

describe("FR-ENG-13: triggers", () => {
  it("FR-ENG-13: every_plies with offset fires on plies offset, offset + n, ...", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook },
        triggers: [{ id: "t", on: { every_plies: 3, offset: 1 }, do: [msg("tick")] }],
        place: { a1: "R", h8: "r" },
      }),
    );
    const fired: number[] = [];
    let st = s;
    for (const m of shuffle(8)) {
      const r = play(rules, st, m);
      if (messages(r.events).length) fired.push(r.state.ply);
      st = r.state;
    }
    expect(fired).toEqual([1, 4, 7]);
  });

  it("FR-ENG-13: triggers run in declaration order (B→N then N→B leaves bishops)", () => {
    const bishop = { name: "B", moves: [{ kind: "slide", vector: [1, 1], symmetry: "all" }] };
    const knight = { name: "N", moves: [{ kind: "leap", vector: [1, 2], symmetry: "all" }] };
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook, B: bishop, N: knight },
        triggers: [
          {
            id: "b2n",
            on: { every_plies: 1 },
            do: [{ transform: { from: "B", to: "N", scope: "both" } }],
          },
          {
            id: "n2b",
            on: { every_plies: 1 },
            do: [{ transform: { from: "N", to: "B", scope: "both" } }],
          },
        ],
        place: { a1: "R", c1: "B", h8: "r" },
      }),
    );
    expect(pieceAt(rules, play(rules, s, "a1a2").state, "c1")?.type).toBe("B");
  });

  it("FR-ENG-13: depth 1 — a loss caused by an effect fires on_piece_lost on the next ply (Q23)", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook, P: pawn },
        triggers: [
          {
            id: "kill",
            on: { every_plies: 1 },
            do: [{ remove: { scope: "opponent", piece: "P" } }],
            limit: { perGame: 1 },
          },
          {
            id: "mourn",
            on: { on_piece_lost: { piece: "P", cause: ["effect"] } },
            do: [msg("lost")],
          },
        ],
        place: { a1: "R", h8: "r", d7: "p" },
      }),
    );
    const first = play(rules, s, "a1a2");
    expect(pieceAt(rules, first.state, "d7")).toBeNull();
    expect(messages(first.events)).toEqual([]);
    const second = play(rules, first.state, "h8h7");
    expect(messages(second.events)).toEqual(["lost"]);
  });

  it("FR-ENG-13: limit perGame and perSide cap how often a trigger fires", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook },
        triggers: [
          { id: "once", on: { every_plies: 1 }, do: [msg("once")], limit: { perGame: 1 } },
          { id: "side", on: { every_plies: 1 }, do: [msg("side")], limit: { perSide: 1 } },
        ],
        place: { a1: "R", h8: "r" },
      }),
    );
    const r = play(rules, s, ...shuffle(6));
    expect(messages(r.events)).toEqual(["once", "side", "side"]);
  });

  it("FR-ENG-13: events on_capture, on_move, on_promote, on_piece_count, on_turn_start and conditions", () => {
    const q = { name: "Q", moves: [] };
    const { rules, s } = start(
      mini({
        ...ELIM,
        turn: { movesPerTurn: 2 },
        pieces: { R: rook, P: { ...pawn }, Q: q },
        rules: [{ type: "promotion", pieces: ["P"], to: ["Q"] }],
        triggers: [
          { id: "cap", on: { on_capture: { by: "R", of: "P" } }, do: [msg("capture")] },
          { id: "mv", on: { on_move: { piece: "P" } }, do: [msg("pawn moved")] },
          { id: "pro", on: { on_promote: true }, do: [msg("promoted")] },
          {
            id: "cnt",
            on: { on_piece_count: { side: "black", piece: "P", lte: 0 } },
            do: [msg("no black pawns")],
            limit: { perGame: 1 },
          },
          {
            id: "turn",
            on: { on_turn_start: true },
            if: [{ side_to_move: "white" }, { ply_gte: 3 }],
            do: [msg("white turn")],
          },
        ],
        place: { a1: "R", g7: "P", a5: "p", h8: "r" },
      }),
    );
    const r1 = play(rules, s, "a1a5"); // capture, first ply of White's turn (ply 1: ply_gte fails)
    expect(messages(r1.events)).toEqual(["capture", "no black pawns"]);
    const r2 = play(rules, r1.state, "g7g8=Q"); // second ply, same turn
    expect(messages(r2.events)).toEqual(["pawn moved", "promoted"]);
    const r3 = play(rules, r2.state, "h8h7", "h7h6", "a5a4"); // ply 5 starts White's turn
    expect(messages(r3.events)).toEqual(["white turn"]);
  });

  it("FR-ENG-13: random conditions use the seeded RNG (same seed, same outcome)", () => {
    const spec = mini({
      ...ELIM,
      draw: { repetition: null },
      pieces: { R: rook },
      triggers: [
        { id: "coin", on: { every_plies: 1 }, if: [{ random: { p: 0.5 } }], do: [msg("heads")] },
      ],
      place: { a1: "R", h8: "r" },
    });
    const runs = [SEED, SEED].map((seed) => {
      const { rules, s } = start(spec, seed);
      return messages(play(rules, s, ...shuffle(20)).events).length;
    });
    expect(runs[0]).toBe(runs[1]);
    expect(runs[0]).toBeGreaterThan(2);
    expect(runs[0]).toBeLessThan(18);
  });
});

describe("FR-ENG-14: effects", () => {
  it("FR-ENG-14: transform with select weakest/strongest picks one piece by value", () => {
    const q = { name: "Q", value: 9, moves: [] };
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook, P: pawn, Q: q },
        triggers: [
          {
            id: "t",
            on: { every_plies: 1 },
            do: [{ transform: { from: "*", to: "Q", scope: "mover", select: "weakest" } }],
            limit: { perGame: 1 },
          },
        ],
        place: { a1: "R", c2: "P", h8: "r" },
      }),
    );
    expect(pieceAt(rules, play(rules, s, "a1a2").state, "c2")?.type).toBe("Q");
  });

  it("FR-ENG-14: respawn timing due = plyBefore + 2 × delayTurns, retried while blocked", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook, P: { ...pawn, moves: [] } },
        triggers: [
          {
            id: "back",
            on: { on_piece_lost: { piece: "P" } },
            do: [{ respawn: { piece: "trigger_piece", delayTurns: 1 } }],
          },
        ],
        place: { a1: "R", a5: "p", h8: "r" },
      }),
    );
    const r1 = play(rules, s, "a1a5"); // ply 1, plyBefore 0 → due 2
    expect(pieceAt(rules, r1.state, "a5")?.type).toBe("R");
    const r2 = play(rules, r1.state, "h8h7"); // ply 2: home a5 is occupied by the rook → stays queued
    expect(r2.state.pendingRespawns).toHaveLength(1);
    const r3 = play(rules, r2.state, "a5a1"); // ply 3: home is free again
    expect(pieceAt(rules, r3.state, "a5")).toMatchObject({ type: "P", side: 1 });
    expect(r3.events.some((e) => e.type === "respawn")).toBe(true);
  });

  it("FR-ENG-14: spawn respects the 16 created pieces per turn cap", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook, P: pawn },
        triggers: [
          {
            id: "flood",
            on: { every_plies: 1 },
            do: [
              { spawn: { piece: "P", side: "mover", at: "random_empty", count: 16 } },
              { spawn: { piece: "P", side: "mover", at: "random_empty", count: 16 } },
            ],
            limit: { perGame: 1 },
          },
        ],
        place: { a1: "R", h8: "r" },
      }),
    );
    const r = play(rules, s, "a1a2");
    expect(r.events.filter((e) => e.type === "spawn")).toHaveLength(16);
  });

  it("FR-ENG-14: merge fuses the mover with an adjacent friendly partner (Q18)", () => {
    const n = { name: "N", moves: [{ kind: "leap", vector: [1, 2], symmetry: "all" }] };
    const b = { name: "B", moves: [] };
    const a = { name: "A", moves: [] };
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { N: n, B: b, A: a },
        triggers: [
          {
            id: "m",
            on: { on_move: { piece: "N" } },
            do: [{ merge: { a: "N", b: "B", into: "A" } }],
          },
        ],
        place: { b1: "N", d3: "B", h8: "n" },
      }),
    );
    const r = play(rules, s, "b1c3");
    expect(pieceAt(rules, r.state, "c3")?.type).toBe("A");
    expect(pieceAt(rules, r.state, "d3")).toBeNull();
    expect(r.events.some((e) => e.type === "merge")).toBe(true);
  });

  it("FR-ENG-14: split, remove, tile add/remove and grant_ability", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        pieces: { R: rook, P: pawn },
        abilities: [{ id: "tp", kind: "teleport", uses: 1 }],
        triggers: [
          {
            id: "split",
            on: { on_move: { piece: "R" } },
            do: [{ split: { piece: "R", into: ["R", "P"] } }],
            limit: { perGame: 1 },
          },
          {
            id: "tile",
            on: { every_plies: 2 },
            do: [
              { tile: { op: "add", kind: "hazard", at: ["e5"] } },
              { grant_ability: { ability: "tp", side: "black", uses: 2 } },
            ],
            limit: { perGame: 1 },
          },
          {
            id: "untile",
            on: { every_plies: 4 },
            do: [{ tile: { op: "remove", kind: "hazard", at: ["e5"] } }],
            limit: { perGame: 1 },
          },
        ],
        place: { a1: "R", h8: "r" },
      }),
    );
    const r1 = play(rules, s, "a1a4");
    expect(r1.events.some((e) => e.type === "split")).toBe(true);
    expect(r1.state.pieces.filter((p) => p && p.side === 0)).toHaveLength(2);
    const r2 = play(rules, r1.state, "h8h7");
    expect((r2.state.tiles[squareIndex("e5", 8)] ?? 0) & TILE.hazard).toBeTruthy();
    expect(r2.state.abilityUses[1].tp).toBe(3);
    const r4 = play(rules, r2.state, "a4a5", "h7h8");
    expect((r4.state.tiles[squareIndex("e5", 8)] ?? 0) & TILE.hazard).toBe(0);
  });
});

describe("FR-ENG-15: rule phases", () => {
  it("FR-ENG-15: Rule Roulette swaps to the wild phase at ply 6 and back at ply 12", () => {
    const rules = presetRules("rule_roulette");
    let s = initialState(rules, SEED);
    const knightMoves = () => targets(rules, s, "g1");
    expect(knightMoves()).toEqual(["f3", "h3"]);
    const seq = ["b1c3", "b8c6", "c3b1", "c6b8", "b1c3", "b8c6"];
    s = play(rules, s, ...seq).state;
    expect(s.phase).toBe("wild");
    expect(knightMoves()).toEqual(expect.arrayContaining(["f3", "h3", "h4"]));
    s = play(rules, s, "c3b1", "c6b8", "b1c3", "b8c6", "c3b1", "c6b8").state;
    expect(s.phase).toBe("base");
    expect(legalMoves(rules, s).length).toBe(20);
  });

  it("FR-ENG-15: a phase's win list replaces the base list", () => {
    const { rules, s } = start(
      mini({
        win: [{ eliminate: true }],
        pieces: { R: rook },
        phases: [{ id: "race", win: [{ capture_count: 1 }] }],
        triggers: [
          {
            id: "go",
            on: { every_plies: 1 },
            do: [{ swap_rule_phase: { phase: "race" } }],
            limit: { perGame: 1 },
          },
        ],
        place: { a1: "R", h8: "r", a5: "r" },
      }),
    );
    const r = play(rules, s, "a1a5");
    expect(r.state.result).toEqual({ winner: 0, reason: "capture_count" });
  });
});
