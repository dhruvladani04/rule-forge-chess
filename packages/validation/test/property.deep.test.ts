import { describe, expect, it } from "vitest";
import { runProperty } from "./helpers.js";

// CI deep job (decided M3): 10,000 generated specs on every PR. RF_PROPERTY_RUNS overrides.
describe("FR-VAL-12: property tests, full size", () => {
  const runs = Number(process.env.RF_PROPERTY_RUNS ?? 10_000);
  it(`FR-VAL-12: ${runs} generated specs × ≤ 100 plies: zero crashes, all invariants, deterministic hashes`, () => {
    const { compiled, plies } = runProperty(runs, 7);
    expect(compiled).toBeGreaterThanOrEqual(Math.floor(runs * 0.7));
    expect(plies).toBeGreaterThan(runs * 5);
  });
});
