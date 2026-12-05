import { loadPreset, normalize } from "@rf/spec";
import { arbitraryPlayableSpec } from "@rf/spec/arbitrary";
import { compile, initialState, type CompiledRules } from "@rf/engine";
import fc from "fast-check";
import { DEFAULT_SEED, gameSeed, playGame } from "../src/index.js";

export const presetRules = (id: string): CompiledRules => {
  const c = compile(loadPreset(id));
  if (!c.ok) throw new Error(id);
  return c.value;
};

/**
 * FR-VAL-12 property: generated specs × ≤ 100 random plies (abilities included): zero crashes, zero
 * invariant violations, and the same seed replays to the same final hash. Returns coverage counts.
 */
export function runProperty(runs: number, seed: number): { compiled: number; plies: number } {
  let compiled = 0;
  let plies = 0;
  fc.assert(
    fc.property(arbitraryPlayableSpec(), fc.integer({ min: 0, max: 1e6 }), (raw, gameIndex) => {
      const n = normalize(raw);
      if (!n.spec)
        throw new Error(`generator produced an invalid spec: ${JSON.stringify(n.errors)}`);
      const c = compile(n.spec);
      if (!c.ok) return; // semantic compile errors are a valid outcome
      compiled++;
      const play = () =>
        playGame(
          c.value,
          initialState(c.value, gameSeed(DEFAULT_SEED, gameIndex)),
          gameIndex,
          { kind: "random", abilityRate: 0.2 },
          { maxPlies: 100, deepEvery: 10 },
        );
      const a = play();
      if (a.findings.length)
        throw new Error(`invariant violated: ${JSON.stringify(a.findings[0])}`);
      const b = play();
      if (a.finalHash !== b.finalHash)
        throw new Error("same seed + moves gave a different final hash");
      plies += a.plies;
    }),
    { numRuns: runs, seed },
  );
  return { compiled, plies };
}
