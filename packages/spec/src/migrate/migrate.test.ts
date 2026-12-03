import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { migrate, migrateFromPrototype } from "./index.js";
import { PROTOTYPE_PRESETS } from "./prototype-presets.js";

// Test-only: load the real prototype to prove our data copy is verbatim. Product code never imports it.
// It is a UMD script and the repo root is "type": "module", so evaluate it in a CommonJS-style sandbox.
const source = readFileSync(new URL("../../../../prototype/presets.js", import.meta.url), "utf8");
const sandbox = { module: { exports: {} as unknown } };
runInNewContext(source, sandbox);
const RFP = sandbox.module.exports as { PRESETS: { id: string; make: () => unknown }[] };

const proto = (id: string) => PROTOTYPE_PRESETS[id]?.() as Record<string, unknown>;
const ok = (raw: unknown) => {
  const r = migrate(raw);
  expect(r.errors).toEqual([]);
  if (!r.spec) throw new Error("migration failed");
  return r.spec;
};

describe("FR-SPEC-7: migrateFromPrototype", () => {
  it("FR-SPEC-7: our copy of the prototype presets equals prototype/presets.js", () => {
    expect(RFP.PRESETS.map((p) => p.id).sort()).toEqual(Object.keys(PROTOTYPE_PRESETS).sort());
    for (const p of RFP.PRESETS) expect(proto(p.id)).toEqual(p.make());
  });

  for (const id of Object.keys(PROTOTYPE_PRESETS)) {
    it(`FR-SPEC-7: prototype preset "${id}" migrates and normalizes`, () => {
      const r = migrate(proto(id));
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
      expect(r.spec?.specVersion).toBe(1);
    });
  }

  it("FR-SPEC-7: rows → board size, letters → placement, # ^ digits → wall/hazard/portal tiles", () => {
    const s = ok(proto("garden"));
    expect(s.board).toMatchObject({ width: 7, height: 7 });
    expect(s.setup.placement).toEqual([
      "rnbkbnr",
      "ppppppp",
      ".......",
      ".......",
      ".......",
      "PPPPPPP",
      "RNBKBNR",
    ]);
    expect(s.board.tiles).toEqual([
      { kind: "wall", at: ["b4", "f4"], owner: "any" },
      { kind: "hazard", at: ["d5", "d3"], owner: "any" },
      { kind: "portal", pairId: "1", at: ["b5", "f3"], owner: "any" },
      { kind: "portal", pairId: "2", at: ["f5", "b3"], owner: "any" },
    ]);
  });

  it("FR-SPEC-7: atom k/d/sym/mode/range/jump → kind/vector/symmetry/mode/range/jump", () => {
    const { spec } = migrateFromPrototype({
      rows: ["k..", "...", "..K"],
      pieces: {
        K: { royal: true, atoms: [{ k: "leap", d: [1, 0], sym: "all" }] },
        S: { atoms: [{ k: "slide", d: [1, 1], sym: "xy", mode: "capture", range: 3, jump: true }] },
        T: { atoms: [{ k: "slide", d: [0, 1] }] },
      },
    });
    const pieces = spec.pieces as Record<string, { moves: unknown[] }>;
    expect(pieces.S?.moves[0]).toEqual({
      kind: "slide",
      vector: [1, 1],
      symmetry: "xy",
      mode: "capture",
      range: 3,
      jump: true,
    });
    // Prototype slide range 12 meant "unlimited" on its boards → no range in v1.
    expect(pieces.T?.moves[0]).toEqual({
      kind: "slide",
      vector: [0, 1],
      symmetry: "none",
      mode: "both",
    });
  });

  it("FR-SPEC-7: first/clear → conditions [first_move] / pathClear", () => {
    const s = ok(proto("classic"));
    expect(s.pieces.P?.moves[1]).toMatchObject({
      pathClear: true,
      conditions: [{ first_move: true }],
    });
  });

  it("FR-SPEC-7: promotion { piece, to } → { pieces: [piece], to, zone: far_rank }", () => {
    const s = ok(proto("classic"));
    expect(s.rules).toContainEqual({
      type: "promotion",
      pieces: ["P"],
      to: ["Q", "R", "B", "N"],
      zone: "far_rank",
    });
  });

  it("FR-SPEC-7: transform_every → every_plies trigger with a transform (scope both)", () => {
    const s = ok(proto("shift"));
    expect(s.triggers[0]).toMatchObject({
      on: { every_plies: 5 },
      do: [{ transform: { from: "B", to: "N", scope: "both", select: "all" } }],
    });
  });

  it("FR-SPEC-7: transform_every who=mover → scope mover", () => {
    const { spec } = migrateFromPrototype({
      rows: ["k..", "...", "..K"],
      pieces: { K: { royal: true, atoms: [] } },
      rules: [{ type: "transform_every", every: 3, from: "K", to: "K", who: "mover" }],
    });
    expect((spec.triggers as { do: unknown[] }[])[0]?.do[0]).toMatchObject({
      transform: { scope: "mover" },
    });
  });

  it("FR-SPEC-7: evolve_on_capture → on_capture trigger transforming the trigger piece", () => {
    const { spec } = migrateFromPrototype({
      rows: ["k..", "...", "P.K"],
      pieces: { K: { royal: true, atoms: [] }, P: { atoms: [] }, N: { atoms: [] } },
      rules: [{ type: "evolve_on_capture", piece: "P", to: "N" }],
    });
    expect(spec.triggers).toEqual([
      expect.objectContaining({
        on: { on_capture: { by: "P" } },
        do: [{ transform: { from: "P", to: "N", scope: "trigger_piece" } }],
      }),
    ]);
  });

  it("FR-SPEC-7: respawn → on_piece_lost (capture + hazard) with a delayed respawn of the trigger piece", () => {
    const s = ok(proto("shift"));
    expect(s.triggers[2]).toMatchObject({
      on: { on_piece_lost: { piece: "P", cause: ["capture", "hazard"], side: "any" } },
      do: [{ respawn: { piece: "trigger_piece", delayTurns: 2, at: "home" } }],
    });
  });

  it("FR-SPEC-7: teleport '*' and undo keep their semantics", () => {
    const camel = ok(proto("camel"));
    expect(camel.abilities[0]).toMatchObject({
      kind: "teleport",
      pieces: ["P"],
      target: "empty",
      uses: 1,
      consumesTurn: true,
    });
    const star = migrateFromPrototype({
      rows: ["k..", "...", "..K"],
      pieces: { K: { royal: true, atoms: [] } },
      abilities: [{ id: "t", kind: "teleport", pieces: ["*"] }],
    });
    expect((star.spec.abilities as { pieces: unknown }[])[0]?.pieces).toBe("*");
    expect(ok(proto("amazon")).abilities[0]).toMatchObject({ kind: "undo", uses: 1 });
  });

  it("FR-SPEC-7: empty win → capture_royal when a royal exists, else eliminate (never checkmate)", () => {
    const royal = migrateFromPrototype({
      rows: ["k..", "...", "..K"],
      pieces: { K: { royal: true, atoms: [] } },
    });
    expect(royal.spec.win).toEqual([{ capture_royal: true }]);
    const none = migrateFromPrototype({
      rows: ["p..", "...", "..P"],
      pieces: { P: { atoms: [] } },
    });
    expect(none.spec.win).toEqual([{ eliminate: true }]);
  });

  it("FR-SPEC-7: reach_rank / capture_count → reach far_rank / capture_count", () => {
    expect(ok(proto("garden")).win).toEqual([
      { capture_royal: true },
      { reach: { piece: "K", zone: "far_rank" } },
    ]);
    const { spec } = migrateFromPrototype({
      rows: ["k..", "...", "..K"],
      pieces: { K: { royal: true, atoms: [] } },
      win: [{ type: "capture_count", n: 4 }],
    });
    expect(spec.win).toEqual([{ capture_count: 4 }]);
  });

  it("FR-SPEC-7: maxPlies and noMoves move into draw; implicit no-check, no repetition", () => {
    const s = ok(proto("amazon"));
    expect(s.draw).toMatchObject({ maxPlies: 200, noMoves: "draw", repetition: null });
    expect(s.rules).toContainEqual({ type: "check", enforce: false });
    expect(s.rules.some((r) => r.type === "castling" || r.type === "en_passant")).toBe(false);
  });
});

describe("FR-SPEC-8: migrate between versions", () => {
  it("FR-SPEC-8: v1 passes through, other versions are rejected", () => {
    expect(migrate({ specVersion: 1 }).errors).toEqual([]);
    expect(migrate({ specVersion: 7 }).errors[0]?.code).toBe("UNSUPPORTED_VERSION");
  });
});
