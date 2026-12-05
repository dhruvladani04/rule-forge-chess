import { loadPreset } from "@rf/spec";
import { describe, expect, it } from "vitest";
import { checkProperties, expandVector, findPieces, type Prop } from "../src/index.js";

const classic = loadPreset("classic");

describe("06: eval property assertions", () => {
  it("06: symmetry expansion (all = signs and swap)", () => {
    expect(expandVector([1, 2], "all").sort()).toEqual(
      ["1,2", "-1,2", "1,-2", "-1,-2", "2,1", "2,-1", "-2,1", "-2,-1"].sort(),
    );
    expect(expandVector([1, 1], "x").sort()).toEqual(["-1,1", "1,1"]);
  });

  it("06: classic satisfies its own description", () => {
    const props: Prop[] = [
      { hasPiece: { id: "N", name: "knight" } },
      { pieceMove: { piece: "Knight", kind: "leap", vector: [2, -1] } },
      { pieceMove: { piece: "P", vector: [0, 2], hasCondition: "first_move" } },
      { pieceRoyal: { piece: "King", royal: true } },
      { hasRule: { type: "castling" } },
      { noWin: true },
      { board: { width: 8, height: 8 } },
      { pieceLacksVector: { piece: "R", vector: [1, 1] } },
    ];
    const r = checkProperties(classic, props);
    expect(r.results.filter((x) => !x.pass)).toEqual([]);
  });

  it("06: presets with mechanics are recognised", () => {
    expect(
      checkProperties(loadPreset("camel_charge"), [
        { hasAbility: { kind: "teleport", uses: 1 } },
        { pieceMove: { piece: "Camel", vector: [3, 1] } },
      ]).passed,
    ).toBe(2);
    expect(
      checkProperties(loadPreset("portal_garden"), [
        { hasTile: { kind: "portal" } },
        { hasTile: { kind: "hazard" } },
      ]).passed,
    ).toBe(2);
    expect(
      checkProperties(loadPreset("rule_roulette"), [
        { phases: { min: 1 } },
        { hasTrigger: { effect: "swap_rule_phase" } },
      ]).passed,
    ).toBe(2);
    expect(
      checkProperties(loadPreset("king_of_the_hill"), [{ winIncludes: "control" }, { noWin: true }])
        .passed,
    ).toBe(1);
  });

  it("06: reach, capture, start counts, promotion and JSON checks on classic", () => {
    const pass = (p: Prop) => checkProperties(classic, [p]).results[0]?.pass;
    expect(pass({ reaches: { piece: "R", to: [7, 0] } })).toBe(true);
    expect(pass({ reaches: { piece: "R", to: [1, 1] } })).toBe(false);
    expect(pass({ notReaches: { piece: "N", to: [1, 3] } })).toBe(true);
    expect(pass({ reaches: { piece: "P", to: [1, 1], mode: "capture" } })).toBe(true);
    expect(pass({ reaches: { piece: "P", to: [1, 1], mode: "move" } })).toBe(false);
    expect(pass({ reaches: { piece: "K", to: [1, 1] } })).toBe(true);
    expect(pass({ noCapture: "N" })).toBe(false);
    expect(pass({ startCount: { piece: "P", side: "white", count: 8 } })).toBe(true);
    expect(pass({ startCount: { piece: "Queen", side: "black", min: 2 } })).toBe(false);
    expect(pass({ promotionTo: ["Q", "R", "B", "N"] })).toBe(true);
    expect(pass({ promotionTo: ["Q"] })).toBe(false);
    expect(pass({ jsonEquals: { path: "board", value: { width: 8 } } })).toBe(true);
    expect(pass({ jsonEquals: { path: "turn.firstTurnMoves", value: 1 } })).toBe(false);
    expect(pass({ jsonExists: "rules" })).toBe(true);
    expect(pass({ not: { hasTile: { kind: "portal" } } })).toBe(true);
    expect(pass({ anyOf: [{ hasTile: { kind: "portal" } }, { board: { width: 8 } }] })).toBe(true);
    expect(pass({ noAbility: "teleport" })).toBe(true);
  });

  it("06: id refs match exactly and names match whole words (regression: P matched Bishop)", () => {
    const noPawns = structuredClone(classic);
    delete (noPawns.pieces as Record<string, unknown>).P;
    expect(findPieces(noPawns, "P")).toEqual([]);
    expect(findPieces(classic, "Bishop")).toEqual(["B"]);
    expect(findPieces(classic, "bishop")).toEqual(["B"]);
    expect(findPieces(classic, "Bish")).toEqual([]);
    const arch = structuredClone(classic);
    (arch.pieces as Record<string, unknown>).A = { ...classic.pieces.B, name: "Archbishop" };
    expect(findPieces(arch, "Archbishop")).toEqual(["A"]);
  });

  it("06: tiles by square and wins by value", () => {
    const garden = loadPreset("portal_garden");
    const portal = garden.board.tiles.find((t) => t.kind === "portal");
    const sq = portal?.at[0] ?? "";
    expect(
      checkProperties(garden, [
        { tileAt: { kind: "portal", square: sq } },
        { tileAt: { kind: "wall", square: sq } },
      ]).passed,
    ).toBe(1);
    const hill = loadPreset("king_of_the_hill");
    expect(
      checkProperties(hill, [
        { winIncludes: { key: "control", value: { turns: 1 } } },
        { winIncludes: { key: "control", value: { turns: 2 } } },
      ]).passed,
    ).toBe(1);
  });

  it("06: edit checks compare against the current spec", () => {
    const edited = structuredClone(classic);
    (edited.pieces.N as { moves: unknown[] }).moves = [
      {
        kind: "leap",
        vector: [1, 3],
        symmetry: "all",
        mode: "both",
        jump: false,
        pathClear: false,
        conditions: [],
        captureStyle: "replace",
      },
    ];
    edited.meta.name = "Camel";
    expect(checkProperties(edited, [{ onlyChanges: ["pieces.N"] }], classic).passed).toBe(1);
    expect(checkProperties(edited, [{ unchanged: ["pieces.N"] }], classic).passed).toBe(0);
    expect(
      checkProperties(edited, [{ onlyChanges: ["pieces.R"] }], classic).results[0]?.why,
    ).toContain("pieces.N");
  });
});
