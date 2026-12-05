import { PRESETS, loadPreset, normalize } from "@rf/spec";
import { describe, expect, it } from "vitest";
import { compile, initialState } from "../src/index.js";
import { KING, ROOK, SEED, mini, pieceAt, play, start, targets } from "./helpers.js";

const ELIM = { win: [{ eliminate: true }] };
const rook = { name: "R", moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };

describe("FR-ENG-12: tiles", () => {
  it("FR-ENG-12: hazard destroys a piece that ends its move there and emits hazard_kill", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        board: { tiles: [{ kind: "hazard", at: ["a3"] }] },
        pieces: { R: rook },
        place: { a1: "R", h8: "r" },
      }),
    );
    const r = play(rules, s, "a1a3");
    expect(pieceAt(rules, r.state, "a3")).toBeNull();
    expect(r.events.some((e) => e.type === "hazard_kill")).toBe(true);
  });
  it("FR-ENG-12: portal warps to its twin if empty, else the piece stays", () => {
    const tiles = [{ kind: "portal", pairId: "p", at: ["a3", "h6"] }];
    const { rules, s } = start(
      mini({ ...ELIM, board: { tiles }, pieces: { R: rook }, place: { a1: "R", h8: "r" } }),
    );
    const r = play(rules, s, "a1a3");
    expect(pieceAt(rules, r.state, "h6")?.type).toBe("R");
    expect(r.events.some((e) => e.type === "portal_warp")).toBe(true);
    const blocked = start(
      mini({
        ...ELIM,
        board: { tiles },
        pieces: { R: rook },
        place: { a1: "R", h6: "r", h8: "r" },
      }),
    );
    expect(pieceAt(blocked.rules, play(blocked.rules, blocked.s, "a1a3").state, "a3")?.type).toBe(
      "R",
    );
  });
  it("FR-ENG-12: walls block; slow tiles end a slide; shield tiles prevent capture", () => {
    const { rules, s } = start(
      mini({
        ...ELIM,
        board: {
          tiles: [
            { kind: "wall", at: ["b1"] },
            { kind: "slow", at: ["a3"] },
            { kind: "shield", at: ["h1"] },
          ],
        },
        pieces: { R: rook },
        place: { a1: "R", g1: "R", h1: "r", h8: "r" },
      }),
    );
    expect(targets(rules, s, "a1")).toEqual(["a2", "a3"]);
    expect(targets(rules, s, "g1")).not.toContain("h1");
  });
  it("FR-ENG-12: custom tiles only act through on_enter_tile triggers (by tile id)", () => {
    const spec = mini({
      ...ELIM,
      board: {
        tiles: [
          { id: "altar", kind: "custom", at: ["a4"] },
          { kind: "spawn", at: ["c1"], owner: "white" },
        ],
      },
      pieces: { R: rook },
      triggers: [
        {
          id: "bless",
          on: { on_enter_tile: { kind: "custom", tile: "altar" } },
          do: [{ spawn: { piece: "R", side: "mover", at: "spawn_tile" } }],
        },
      ],
      place: { a1: "R", h8: "r" },
    });
    const { rules, s } = start(spec);
    const r = play(rules, s, "a1a4");
    expect(pieceAt(rules, r.state, "c1")?.type).toBe("R"); // spawn tile used
  });
});

describe("FR-ENG-1: compile and L1 checks", () => {
  const issues = (input: unknown) => {
    const n = normalize(input);
    if (!n.spec) throw new Error(JSON.stringify(n.errors));
    const c = compile(n.spec);
    return {
      errors: c.ok ? [] : c.errors.map((e) => e.code),
      warnings: c.warnings.map((w) => w.code),
    };
  };

  it("FR-ENG-1: every preset compiles without errors", () => {
    for (const p of PRESETS) expect(compile(loadPreset(p.id)).ok, p.id).toBe(true);
  });
  it("FR-ENG-1: NO_WIN_CONDITION without royals or an explicit win", () => {
    expect(issues(mini({ pieces: { R: rook }, place: { a1: "R", h8: "r" } })).errors).toContain(
      "NO_WIN_CONDITION",
    );
  });
  it("FR-ENG-1: NO_ROYAL when checkmate needs a royal one side lacks", () => {
    expect(
      issues(mini({ pieces: { K: KING, R: ROOK }, place: { a1: "K", h8: "r" } })).errors,
    ).toContain("NO_ROYAL");
  });
  it("FR-ENG-1: SIDE_HAS_NO_PIECES", () => {
    expect(issues(mini({ ...ELIM, pieces: { R: rook }, place: { a1: "R" } })).errors).toContain(
      "SIDE_HAS_NO_PIECES",
    );
  });
  it("FR-ENG-1: PIECE_ON_BLOCKED_SQUARE", () => {
    expect(
      issues(
        mini({
          ...ELIM,
          board: { tiles: [{ kind: "wall", at: ["a1"] }] },
          pieces: { R: rook },
          place: { a1: "R", h8: "r" },
        }),
      ).errors,
    ).toContain("PIECE_ON_BLOCKED_SQUARE");
  });
  it("FR-ENG-1: NO_PROMOTION_TILES", () => {
    expect(
      issues(
        mini({
          ...ELIM,
          pieces: { R: rook },
          rules: [{ type: "promotion", pieces: ["R"], to: ["R"], zone: "tiles" }],
          place: { a1: "R", h8: "r" },
        }),
      ).errors,
    ).toContain("NO_PROMOTION_TILES");
  });
  it("FR-ENG-1: ABILITY_TARGET_INVALID and UNSUPPORTED_EFFECT", () => {
    const r = issues(
      mini({
        ...ELIM,
        pieces: { R: rook },
        abilities: [{ id: "sw", kind: "swap", target: "empty" }],
        triggers: [
          {
            id: "t",
            on: { on_promote: true },
            do: [{ tile: { op: "add", kind: "portal", at: ["c3"] } }],
          },
        ],
        place: { a1: "R", h8: "r" },
      }),
    );
    expect(r.errors).toEqual(
      expect.arrayContaining(["ABILITY_TARGET_INVALID", "UNSUPPORTED_EFFECT"]),
    );
  });
  it("FR-ENG-1: MIRROR_CONFLICT when mirror is set but Black is listed", () => {
    const spec = mini({ ...ELIM, pieces: { R: rook }, place: { a1: "R", h8: "r" } });
    (spec.setup as Record<string, unknown>).mirror = "rotate";
    expect(issues(spec).errors).toContain("MIRROR_CONFLICT");
  });
  it("FR-ENG-1: warnings for royal transforms, royal respawns and unreachable zones", () => {
    const r = issues(
      mini({
        board: { tiles: [{ kind: "wall", at: ["d4"] }] },
        pieces: { K: KING, R: ROOK },
        win: [{ capture_royal: true }, { reach: { piece: "R", zone: ["d4"] } }],
        triggers: [
          {
            id: "t1",
            on: { on_promote: true },
            do: [{ transform: { from: "R", to: "K", scope: "both" } }],
          },
          {
            id: "t2",
            on: { on_piece_lost: { piece: "K" } },
            do: [{ respawn: { piece: "trigger_piece", delayTurns: 1 } }],
          },
        ],
        place: { a1: "K", h8: "k" },
      }),
    );
    expect(r.warnings).toEqual(
      expect.arrayContaining(["TRANSFORM_TO_ROYAL", "RESPAWN_ROYAL", "REACH_ZONE_UNREACHABLE"]),
    );
  });
});

describe("FR-ENG-1: setup mirror and chess960_like (Q22)", () => {
  it("FR-ENG-1: rotate and reflect generate Black from White", () => {
    const base = {
      ...ELIM,
      pieces: { R: rook, K: { name: "K", moves: [] } },
      place: { a1: "R", b2: "K" },
    };
    const rot = mini(base);
    (rot.setup as Record<string, unknown>).mirror = "rotate";
    const a = start(rot);
    expect(pieceAt(a.rules, a.s, "h8")).toMatchObject({ type: "R", side: 1 });
    expect(pieceAt(a.rules, a.s, "g7")).toMatchObject({ type: "K", side: 1 });
    const ref = mini(base);
    (ref.setup as Record<string, unknown>).mirror = "reflect";
    const b = start(ref);
    expect(pieceAt(b.rules, b.s, "a8")).toMatchObject({ type: "R", side: 1 });
  });
  it("FR-ENG-1: chess960_like shuffles White's back rank by seed, mirrors Black, keeps the king between rooks", () => {
    const spec = {
      ...loadPreset("classic"),
      setup: {
        placement: loadPreset("classic").setup.placement,
        random: { kind: "chess960_like", seedPolicy: "per_game" },
      },
    };
    const n = normalize(spec);
    if (!n.spec) throw new Error("bad spec");
    const c = compile(n.spec);
    if (!c.ok) throw new Error("compile failed");
    const s1 = initialState(c.value, SEED);
    const s2 = initialState(c.value, [9, 8, 7, 6]);
    const rank = (s: typeof s1, r: number, side: 0 | 1) =>
      "abcdefgh"
        .split("")
        .map((f) => {
          const p = pieceAt(c.value, s, `${f}${r}`);
          return p && p.side === side ? p.type : ".";
        })
        .join("");
    expect(rank(s1, 1, 0)).toBe(rank(s1, 8, 1));
    expect(rank(s1, 1, 0)).not.toBe(rank(s2, 1, 0));
    const w = rank(s1, 1, 0);
    expect(w.indexOf("R")).toBeLessThan(w.indexOf("K"));
    expect(w.lastIndexOf("R")).toBeGreaterThan(w.indexOf("K"));
    expect(initialState(c.value, SEED).board).toEqual(s1.board); // same seed, same setup
  });
});
