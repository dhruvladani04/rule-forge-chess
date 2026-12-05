import { describe, expect, expectTypeOf, it } from "vitest";
import type { RuleSpec as CoreRuleSpec } from "./core/index.js";
import { effectiveRules, specHash } from "./core/index.js";
import { normalize } from "./normalize.js";
import type { RuleSpec } from "./schema/ruleSpec.js";
import { loadPreset } from "./presets/index.js";

describe("FR-SPEC-1/2: schema and defaults", () => {
  it("FR-SPEC-1: core types are the schema's inferred types", () => {
    expectTypeOf<CoreRuleSpec>().toEqualTypeOf<RuleSpec>();
  });

  it("FR-SPEC-2: an empty object is a valid spec with every default filled", () => {
    const { spec, errors } = normalize({});
    expect(errors).toEqual([]);
    expect(spec).toMatchObject({
      specVersion: 1,
      meta: { name: "Untitled variant", theme: "auto", language: "en", tags: [] },
      board: { width: 8, height: 8, tiles: [] },
      pieces: {},
      setup: { placement: { pieces: [] } },
      turn: { movesPerTurn: 1, mustCapture: false, passAllowed: false },
      rules: [],
      triggers: [],
      abilities: [],
      draw: { maxPlies: 300, repetition: 3, noMoves: "draw", stalemate: "draw" },
      phases: [],
      players: 2,
    });
    expect(spec?.win).toBeUndefined();
  });

  it("FR-SPEC-2: meta.drawishByDesign is optional and absent by default (keeps hashes stable)", () => {
    expect(normalize({}).spec?.meta.drawishByDesign).toBeUndefined();
    expect(normalize({ meta: { drawishByDesign: true } }).spec?.meta.drawishByDesign).toBe(true);
  });

  it("FR-SPEC-2: atom defaults are filled", () => {
    const { spec } = normalize({ pieces: { R: { moves: [{ kind: "slide", vector: [1, 0] }] } } });
    expect(spec?.pieces.R?.moves[0]).toEqual({
      kind: "slide",
      vector: [1, 0],
      symmetry: "none",
      mode: "both",
      jump: false,
      pathClear: false,
      conditions: [],
      captureStyle: "replace",
    });
  });
});

describe("FR-SPEC-4/6: sanitising and structured issues", () => {
  it("FR-SPEC-4: control and bidi characters are stripped from text with a warning", () => {
    const { spec, warnings } = normalize({ meta: { name: "Evil\u0007‮name" } });
    expect(spec?.meta.name).toBe("Evilname");
    expect(warnings).toContainEqual(
      expect.objectContaining({ code: "TEXT_SANITISED", path: "meta.name" }),
    );
  });

  it("FR-SPEC-4: long text is truncated to its cap without splitting emoji", () => {
    const { spec, warnings } = normalize({
      meta: { name: "🐪".repeat(50), description: "x".repeat(300) },
    });
    expect(Array.from(spec?.meta.name ?? "")).toHaveLength(40);
    expect(spec?.meta.description).toHaveLength(240);
    expect(warnings.filter((w) => w.code === "TEXT_TRUNCATED").map((w) => w.path)).toEqual([
      "meta.name",
      "meta.description",
    ]);
  });

  it("FR-SPEC-6: unknown keys are stripped and reported", () => {
    const { spec, warnings } = normalize({ meta: { name: "x", colour: "red" }, extra: 1 });
    expect(spec).not.toBeNull();
    expect(spec && "extra" in spec).toBe(false);
    expect(warnings.map((w) => `${w.code}@${w.path}`)).toEqual([
      "UNKNOWN_KEY_STRIPPED@meta.colour",
      "UNKNOWN_KEY_STRIPPED@extra",
    ]);
  });

  it("FR-SPEC-6: every error has code, path, message and hint", () => {
    const { spec, errors } = normalize({ board: { width: 40 }, pieces: { k: {} } });
    expect(spec).toBeNull();
    expect(errors.length).toBeGreaterThan(0);
    for (const e of errors) {
      expect(e).toEqual({
        code: expect.any(String),
        path: expect.any(String),
        message: expect.any(String),
        hint: expect.any(String),
      });
      expect(e.hint.length).toBeGreaterThan(0);
    }
  });

  it("FR-SPEC-6: normalize never throws on hostile input", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const input of [
      null,
      undefined,
      1,
      "x",
      [],
      cyclic,
      { pieces: null },
      { win: "checkmate" },
    ]) {
      expect(() => normalize(input)).not.toThrow();
      expect(normalize(input).spec).toBeNull();
    }
  });

  it("FR-SPEC-6: normalize is idempotent", () => {
    const once = loadPreset("merge_masters");
    const twice = normalize(once);
    expect(twice.errors).toEqual([]);
    expect(twice.spec).toEqual(once);
  });
});

describe("FR-SPEC-9: specHash and effectiveRules", () => {
  it("FR-SPEC-9: a defaulted spec and its explicit form hash the same", () => {
    const short = normalize({ meta: { name: "A" } }).spec;
    const long = normalize({
      specVersion: 1,
      meta: { name: "A", theme: "auto", tags: [] },
      draw: { maxPlies: 300 },
    }).spec;
    expect(short && long && specHash(short)).toBe(long && specHash(long));
  });

  it("FR-SPEC-9: any rule change changes the hash", () => {
    const a = loadPreset("classic");
    const b = normalize({ ...a, draw: { ...a.draw, maxPlies: 299 } }).spec;
    expect(b && specHash(b)).not.toBe(specHash(a));
    expect(specHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("FR-SPEC-9: win omitted → checkmate with check enforced (04 default)", () => {
    expect(effectiveRules({ win: undefined, rules: [] })).toEqual({
      win: [{ checkmate: true }],
      checkEnforced: true,
    });
    expect(effectiveRules({ win: [], rules: [] }).checkEnforced).toBe(true);
  });

  it("FR-SPEC-9: an explicit win turns check off unless asked for or checkmate is listed", () => {
    expect(effectiveRules({ win: [{ capture_royal: true }], rules: [] }).checkEnforced).toBe(false);
    expect(
      effectiveRules({ win: [{ capture_royal: true }], rules: [{ type: "check", enforce: true }] })
        .checkEnforced,
    ).toBe(true);
    expect(
      effectiveRules({ win: [{ checkmate: true }, { eliminate: true }], rules: [] }).checkEnforced,
    ).toBe(true);
    expect(
      effectiveRules({ win: undefined, rules: [{ type: "check", enforce: false }] }).checkEnforced,
    ).toBe(false);
  });
});
