import { PRESETS } from "@rf/spec";
import { describe, expect, it } from "vitest";
import {
  ENGINE_VERSION,
  applyMove,
  combineKey,
  computeBoardKey,
  features,
  initialState,
  legalMoves,
  moveToString,
  positionKey,
  rulebook,
  stateFromJSON,
  stateHash,
  stateToJSON,
  type CompiledRules,
  type GameState,
} from "../src/index.js";
import { SEED, mini, play, presetRules, start } from "./helpers.js";

/** Plays `n` plies choosing moves by index from a simple deterministic sequence. */
function randomGame(rules: CompiledRules, s: GameState, n: number, salt = 1): GameState[] {
  const out = [s];
  let st = s;
  for (let i = 0; i < n && !st.result; i++) {
    const moves = legalMoves(rules, st);
    if (!moves.length) break;
    const m = moves[(i * 7919 + salt * 104729) % moves.length];
    if (!m) break;
    st = applyMove(rules, st, m).state;
    out.push(st);
  }
  return out;
}
const roundTrip = (s: GameState) => stateFromJSON(JSON.parse(JSON.stringify(stateToJSON(s))));

describe("FR-ENG-19: determinism", () => {
  it("FR-ENG-19: same spec + seed + moves → identical stateHash on every ply, for every preset", () => {
    for (const p of PRESETS) {
      const rules = presetRules(p.id);
      const a = randomGame(rules, initialState(rules, SEED), 40).map(stateHash);
      const b = randomGame(rules, initialState(rules, SEED), 40).map(stateHash);
      expect(a, p.id).toEqual(b);
    }
  });
  it("FR-ENG-19: stateHash and legal moves survive a JSON round trip", () => {
    for (const p of PRESETS) {
      const rules = presetRules(p.id);
      for (const s of randomGame(rules, initialState(rules, SEED), 30, 3)) {
        const back = roundTrip(s);
        expect(stateHash(back)).toBe(stateHash(s));
        expect(legalMoves(rules, back).map((m) => moveToString(rules, m))).toEqual(
          legalMoves(rules, s).map((m) => moveToString(rules, m)),
        );
      }
    }
  });
  it("FR-ENG-19: the 128-bit seed is part of the state (different seeds, different hashes)", () => {
    const rules = presetRules("classic");
    expect(stateHash(initialState(rules, SEED))).not.toBe(
      stateHash(initialState(rules, [1, 2, 3, 4])),
    );
    expect(initialState(rules, [0, 0, 0, 0]).rng.some((x) => x !== 0)).toBe(true);
  });
});

describe("FR-ENG-20: positionKey vs stateHash", () => {
  it("FR-ENG-20: the incremental Zobrist key always equals a fresh recomputation", () => {
    for (const p of PRESETS) {
      const rules = presetRules(p.id);
      for (const s of randomGame(rules, initialState(rules, SEED), 60, 5)) {
        expect(s.boardKey, p.id).toEqual(computeBoardKey(rules, s));
      }
    }
  });
  it("FR-ENG-20: repeated positions share a positionKey while stateHash still differs", () => {
    const rook = { name: "R", moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };
    const { rules, s } = start(
      mini({ win: [{ eliminate: true }], pieces: { R: rook }, place: { a1: "R", h8: "r" } }),
    );
    const back = play(rules, s, "a1a2", "h8h7", "a2a1", "h7h8").state;
    expect(positionKey(rules, back)).toBe(positionKey(rules, s));
    expect(stateHash(back)).not.toBe(stateHash(s));
    expect(back.history[back.history.length - 1]).toBe(back.history[0]);
    expect(combineKey(rules, back)).toEqual(combineKey(rules, s));
  });
});

describe("FR-ENG-21: typed events", () => {
  it("FR-ENG-21: a capture emits capture then move with squares and piece ids", () => {
    const rook = { name: "R", moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };
    const { rules, s } = start(
      mini({
        win: [{ eliminate: true }],
        pieces: { R: rook },
        place: { a1: "R", a5: "r", h8: "r" },
      }),
    );
    const { events } = play(rules, s, "a1a5");
    expect(events.map((e) => e.type)).toEqual(["capture", "move"]);
    expect(events[0]).toMatchObject({ type: "capture", square: 32 });
    expect(events[1]).toMatchObject({ type: "move", from: 0, to: 32 });
  });
  it("FR-ENG-21: a finished game emits game_over", () => {
    const rook = { name: "R", moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };
    const { rules, s } = start(
      mini({ win: [{ eliminate: true }], pieces: { R: rook }, place: { a1: "R", a5: "r" } }),
    );
    expect(play(rules, s, "a1a5").events.at(-1)).toEqual({
      type: "game_over",
      outcome: { winner: 0, reason: "eliminate" },
    });
  });
});

describe("FR-ENG-22: rulebook and features", () => {
  it("FR-ENG-22: every preset has a rulebook with pieces and how to win", () => {
    for (const p of PRESETS) {
      const book = rulebook(presetRules(p.id));
      expect(book.map((sec) => sec.title)).toEqual(
        expect.arrayContaining(["Overview", "Pieces", "How to win"]),
      );
      expect(
        book.flatMap((sec) => sec.lines).every((l) => typeof l === "string" && l.length > 0),
      ).toBe(true);
    }
  });
  it("FR-ENG-22: features tag the mechanics a variant uses", () => {
    expect(features(presetRules("classic"))).toEqual(
      expect.arrayContaining(["8x8", "castling", "en_passant", "check", "checkmate"]),
    );
    expect(features(presetRules("portal_garden"))).toEqual(
      expect.arrayContaining(["portals", "hazards", "walls", "reach"]),
    );
    expect(features(presetRules("rule_roulette"))).toEqual(
      expect.arrayContaining(["phases", "swap_rule_phase"]),
    );
  });
});

describe("FR-ENG-23: bounded work", () => {
  it("FR-ENG-23: 16 triggers each spawning 16 pieces create at most 16 pieces per turn", () => {
    const rook = { name: "R", moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };
    const triggers = Array.from({ length: 16 }, (_, i) => ({
      id: `t${i}`,
      on: { every_plies: 1 },
      do: [{ spawn: { piece: "R", side: "mover", at: "random_empty", count: 16 } }],
    }));
    const { rules, s } = start(
      mini({
        win: [{ eliminate: true }],
        width: 16,
        height: 16,
        pieces: { R: rook },
        triggers,
        place: { a1: "R", p16: "r" },
      }),
    );
    const t0 = performance.now();
    const r = play(rules, s, "a1a2");
    expect(r.events.filter((e) => e.type === "spawn")).toHaveLength(16);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
  it("FR-ENG-26: ENGINE_VERSION is semver", () => {
    expect(ENGINE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
