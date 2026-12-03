import { describe, expect, it } from "vitest";
import { effectiveRules, specHash } from "../core/index.js";
import { PRESETS, loadPreset } from "./index.js";

describe("FR-SPEC-10: presets", () => {
  it("FR-SPEC-10: 8 homepage presets plus the classic_prototype parity fixture", () => {
    expect(PRESETS.filter((p) => p.homepage).map((p) => p.id)).toEqual([
      "classic",
      "camel_charge",
      "shapeshifters",
      "portal_garden",
      "pocket_amazons",
      "rule_roulette",
      "king_of_the_hill",
      "merge_masters",
    ]);
    expect(PRESETS.find((p) => p.id === "classic_prototype")?.homepage).toBe(false);
  });

  for (const p of PRESETS) {
    it(`FR-SPEC-10: preset "${p.id}" normalizes with no errors or warnings`, () => {
      const r = p.load();
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
    });
  }

  it("FR-SPEC-10: every preset has a distinct specHash", () => {
    const hashes = PRESETS.map((p) => specHash(loadPreset(p.id)));
    expect(new Set(hashes).size).toBe(PRESETS.length);
  });

  it("FR-SPEC-10: v1 classic is checkmate with castling and en passant", () => {
    const s = loadPreset("classic");
    expect(effectiveRules(s)).toEqual({ win: [{ checkmate: true }], checkEnforced: true });
    expect(s.rules.map((r) => r.type).sort()).toEqual([
      "castling",
      "check",
      "en_passant",
      "promotion",
    ]);
  });

  it("FR-SPEC-10: classic_prototype keeps capture-the-king with no check, castling or repetition", () => {
    const s = loadPreset("classic_prototype");
    expect(effectiveRules(s)).toEqual({ win: [{ capture_royal: true }], checkEnforced: false });
    expect(s.draw.repetition).toBeNull();
  });

  it("FR-SPEC-10: the new presets use phases, territory and merge effects", () => {
    const roulette = loadPreset("rule_roulette");
    expect(roulette.phases.map((p) => p.id)).toEqual(["base", "wild"]);
    expect(
      roulette.triggers.flatMap((t) => t.do).filter((e) => "swap_rule_phase" in e),
    ).toHaveLength(2);
    const hill = loadPreset("king_of_the_hill");
    expect(hill.win).toContainEqual({
      control: { squares: ["d4", "e4", "d5", "e5"], piece: "K", turns: 1 },
    });
    expect(effectiveRules(hill).checkEnforced).toBe(true);
    const merge = loadPreset("merge_masters");
    expect(merge.triggers.flatMap((t) => t.do).some((e) => "merge" in e)).toBe(true);
  });

  it("FR-SPEC-10: unknown preset ids throw", () => {
    expect(() => loadPreset("nope")).toThrow(/Unknown preset/);
  });
});
