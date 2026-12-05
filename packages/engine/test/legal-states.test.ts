import { PRESETS, normalize } from "@rf/spec";
import { arbitraryPlayableSpec } from "@rf/spec/arbitrary";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  applyMove,
  compile,
  initialState,
  legalMoves,
  legalMovesWithStates,
  moveKey,
  stateHash,
  type CompiledRules,
  type GameState,
} from "../src/index.js";
import { SEED, presetRules } from "./helpers.js";

function same(rules: CompiledRules, s: GameState): void {
  const a = legalMoves(rules, s).map(moveKey);
  const withStates = legalMovesWithStates(rules, s);
  expect(withStates.map((x) => moveKey(x.move))).toEqual(a);
  for (const x of withStates.slice(0, 3)) {
    expect(stateHash(x.state)).toBe(stateHash(applyMove(rules, s, x.move).state));
  }
}

describe("legalMovesWithStates (search helper)", () => {
  it("FR-ENG-11: same move set as legalMoves, and the same resulting states, on every preset", () => {
    for (const p of PRESETS) {
      const rules = presetRules(p.id);
      let s = initialState(rules, SEED);
      for (let i = 0; i < 30 && !s.result; i++) {
        same(rules, s);
        const moves = legalMoves(rules, s);
        if (!moves.length) break;
        s = applyMove(rules, s, moves[(i * 31) % moves.length] ?? (moves[0] as never)).state;
      }
    }
  });

  it("FR-ENG-11: same move set on 150 generated specs", () => {
    fc.assert(
      fc.property(arbitraryPlayableSpec(), (raw) => {
        const n = normalize(raw);
        if (!n.spec) return;
        const c = compile(n.spec);
        if (!c.ok) return;
        let s = initialState(c.value, SEED);
        for (let i = 0; i < 20 && !s.result; i++) {
          same(c.value, s);
          const moves = legalMoves(c.value, s);
          const m = moves[(i * 17) % Math.max(1, moves.length)];
          if (!m) break;
          s = applyMove(c.value, s, m).state;
        }
      }),
      { numRuns: 150, seed: 5 },
    );
  }, 120_000);
});
