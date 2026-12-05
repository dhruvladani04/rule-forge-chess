import { readFileSync, readdirSync } from "node:fs";
import { PRESETS } from "@rf/spec";
import { describe, expect, it } from "vitest";
import {
  ENGINE_VERSION,
  applyMove,
  initialState,
  legalMoves,
  moveToString,
  perft,
  stateHash,
  type Seed,
} from "../src/index.js";
import { presetRules } from "./helpers.js";

// Golden corpus (ADR-007): any rules-semantic change must bump ENGINE_VERSION and re-record these
// in the same PR (pnpm --filter @rf/engine goldens). Otherwise this test fails.
const dir = new URL("./golden/", import.meta.url);
interface Replay {
  engineVersion: string;
  preset: string;
  seed: Seed;
  moves: string[];
  hashes: string[];
}

describe("FR-ENG-26: golden replay corpus", () => {
  const files = readdirSync(new URL("replays/", dir)).filter((f) => f.endsWith(".json"));
  it("FR-ENG-26: one replay per preset", () => {
    expect(files.map((f) => f.replace(".json", "")).sort()).toEqual(
      PRESETS.map((p) => p.id).sort(),
    );
  });
  for (const file of files) {
    it(`FR-ENG-26: ${file} replays with identical per-ply stateHash on ENGINE_VERSION ${ENGINE_VERSION}`, () => {
      const g = JSON.parse(readFileSync(new URL(`replays/${file}`, dir), "utf8")) as Replay;
      expect(g.engineVersion, "re-record goldens after bumping ENGINE_VERSION").toBe(
        ENGINE_VERSION,
      );
      const rules = presetRules(g.preset);
      let s = initialState(rules, g.seed);
      expect(stateHash(s)).toBe(g.hashes[0]);
      g.moves.forEach((text, i) => {
        const m = legalMoves(rules, s).find((x) => moveToString(rules, x) === text);
        expect(m, `${g.preset} ply ${i + 1}: ${text} is legal`).toBeDefined();
        if (!m) return;
        s = applyMove(rules, s, m).state;
        expect(stateHash(s), `${g.preset} ply ${i + 1}`).toBe(g.hashes[i + 1]);
      });
    });
  }
});

describe("FR-ENG-25: frozen perft goldens for every preset", () => {
  const golden = JSON.parse(readFileSync(new URL("perft.json", dir), "utf8")) as {
    engineVersion: string;
    perft: Record<string, number[]>;
  };
  it("FR-ENG-25: goldens were recorded on this ENGINE_VERSION", () =>
    expect(golden.engineVersion).toBe(ENGINE_VERSION));
  for (const p of PRESETS) {
    it(`FR-ENG-25: ${p.id} perft d1-d3 = ${golden.perft[p.id]?.join(" / ")}`, () => {
      const rules = presetRules(p.id);
      const s = initialState(rules, [0x12345678, 0x9abcdef0, 0x0fedcba9, 0x87654321]);
      expect([1, 2, 3].map((d) => perft(rules, s, d))).toEqual(golden.perft[p.id]);
    });
  }
});
