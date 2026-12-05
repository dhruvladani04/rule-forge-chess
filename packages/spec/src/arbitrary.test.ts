import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbitraryPlayableSpec, arbitraryRuleSpec } from "./arbitrary.js";
import { canonicalJSON, specHash } from "./core/index.js";
import { normalize } from "./normalize.js";

// Property runs take a few seconds alone and longer when turbo runs every package in parallel.
const PROPERTY_TIMEOUT_MS = 60_000;

describe("FR-SPEC-11: arbitrary valid specs", () => {
  it(
    "FR-SPEC-11: every generated spec normalizes with no errors (500 cases)",
    () => {
      fc.assert(
        fc.property(arbitraryRuleSpec(), (raw) => {
          const r = normalize(raw);
          expect(r.errors).toEqual([]);
        }),
        { numRuns: 500, seed: 20261203 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    "FR-SPEC-11: normalize is idempotent and canonicalJSON round-trips (300 cases)",
    () => {
      fc.assert(
        fc.property(arbitraryRuleSpec(), (raw) => {
          const once = normalize(raw).spec;
          if (!once) throw new Error("generated an invalid spec");
          const twice = normalize(JSON.parse(canonicalJSON(once))).spec;
          expect(twice).toEqual(once);
          expect(twice && specHash(twice)).toBe(specHash(once));
        }),
        { numRuns: 300, seed: 7 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    "FR-SPEC-11: arbitraryPlayableSpec stays schema-valid (300 cases)",
    () => {
      fc.assert(
        fc.property(arbitraryPlayableSpec(), (raw) => {
          expect(normalize(raw).errors).toEqual([]);
        }),
        { numRuns: 300, seed: 11 },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});
