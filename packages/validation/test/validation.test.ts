import { Worker } from "node:worker_threads";
import { loadPreset } from "@rf/spec";
import {
  applyMove,
  initialState,
  legalMoves,
  moveToString,
  type GameState,
  type Move,
} from "@rf/engine";
import { describe, expect, it } from "vitest";
import {
  BUDGETS,
  DEFAULT_SEED,
  balancedCheck,
  checkL1,
  checkPosition,
  checkPositionDeep,
  checkTransition,
  computeBadge,
  deepCheck,
  playGame,
  positionString,
  quickCheck,
  spotCheck,
  type LevelReport,
} from "../src/index.js";
import { presetRules, runProperty } from "./helpers.js";

const classic = presetRules("classic");
const s0 = initialState(classic, [1, 2, 3, 4]);

describe("FR-VAL-5: L0 + L1", () => {
  it("FR-VAL-5: a valid preset passes within the budgets (L0 < 5 ms, L1 < 20 ms)", () => {
    checkL1(loadPreset("merge_masters")); // warm up
    // Best of 5: a single run on a busy machine can catch a GC pause; the budget is for typical cost.
    const runs = Array.from({ length: 5 }, () =>
      checkL1(loadPreset("merge_masters"), () => performance.now()),
    );
    const r = runs[0];
    expect(r?.rules).not.toBeNull();
    expect(r?.findings.filter((f) => f.level === "error")).toEqual([]);
    expect(Math.min(...runs.map((x) => x.timings.l0))).toBeLessThan(5);
    expect(Math.min(...runs.map((x) => x.timings.l1))).toBeLessThan(20);
  });
  it("FR-VAL-5: schema and semantic errors become findings with a fix hint", () => {
    expect(checkL1({ board: { width: 40 } }).findings[0]).toMatchObject({
      level: "error",
      code: "OUT_OF_RANGE",
      fix: "editor:board.width",
    });
    const noWin = checkL1({
      pieces: { R: { moves: [] } },
      setup: {
        placement: {
          pieces: [
            { at: "a1", piece: "R", side: "white" },
            { at: "h8", piece: "R", side: "black" },
          ],
        },
      },
    });
    expect(noWin.rules).toBeNull();
    expect(noWin.findings.map((f) => f.code)).toContain("NO_WIN_CONDITION");
  });
});

describe("FR-VAL-6: runtime invariants catch corrupted states", () => {
  it("FR-VAL-6: a clean position has no violations (cheap and deep)", () => {
    expect(checkPosition(classic, s0, legalMoves(classic, s0))).toEqual([]);
    expect(checkPositionDeep(classic, s0)).toEqual([]);
  });
  it("FR-VAL-6: board/piece mismatch, wall/hazard occupancy and Zobrist drift are caught", () => {
    const board = s0.board.slice();
    board[0] = -1; // a1 rook vanishes from the board but stays in pieces
    expect(checkPosition(classic, { ...s0, board }, []).map((v) => v.code)).toContain(
      "BOARD_INCONSISTENT",
    );
    const boardKey: [number, number] = [s0.boardKey[0] ^ 1, s0.boardKey[1]];
    expect(checkPosition(classic, { ...s0, boardKey }, []).map((v) => v.code)).toEqual([
      "ZOBRIST_DRIFT",
    ]);
    const tiles = s0.tiles.slice();
    tiles[0] = 1; // wall under the a1 rook
    expect(checkPosition(classic, { ...s0, tiles }, []).map((v) => v.code)).toContain(
      "PIECE_ON_WALL",
    );
  });
  it("FR-VAL-6: a move from the wrong side and a friendly capture are caught", () => {
    const bad: Move[] = [
      { kind: "move", from: 48, to: 40, captures: [] },
      { kind: "move", from: 0, to: 1, captures: [1] },
    ];
    const codes = checkPosition(classic, s0, bad).map((v) => v.code);
    expect(codes).toEqual(expect.arrayContaining(["MOVE_FROM_WRONG_PIECE", "FRIENDLY_CAPTURE"]));
  });
  it("FR-VAL-6: an unexplained piece disappearance is caught", () => {
    const pieces = s0.pieces.slice();
    pieces[0] = null;
    const after: GameState = { ...s0, pieces, ply: 1 };
    expect(checkTransition(s0, after, []).map((v) => v.code)).toEqual(["UNEXPLAINED_PIECE_CHANGE"]);
  });
});

describe("FR-VAL-7/8: metrics and replayable findings", () => {
  it("FR-VAL-7: quick check reports every 07 metric", () => {
    const r = quickCheck(classic);
    expect(r.metrics.games).toBe(BUDGETS.quick.games);
    expect(Object.keys(r.metrics)).toEqual(
      expect.arrayContaining([
        "wins",
        "draws",
        "avgLength",
        "p95Length",
        "avgBranching",
        "decisiveRate",
        "firstMoverAdvantage",
        "abilityUses",
        "triggerFires",
        "deadRules",
        "timePerPositionMs",
      ]),
    );
    expect(r.passed).toBe(true);
  });
  it("FR-VAL-7: dead rules list triggers that never fired and abilities never used", () => {
    const amazons = quickCheck(presetRules("pocket_amazons"));
    expect(
      amazons.metrics.deadRules.every((d) => d.startsWith("trigger:") || d.startsWith("ability:")),
    ).toBe(true);
  });
  it("FR-VAL-8: a violation finding carries the move list and a position that replays", () => {
    const tiles = s0.tiles.slice();
    tiles[0] = 1; // corrupt start: a wall under a1
    const rec = playGame(
      classic,
      { ...s0, tiles },
      0,
      { kind: "random", abilityRate: 0 },
      { maxPlies: 3, deepEvery: 0 },
    );
    const f = rec.findings[0];
    expect(f).toMatchObject({ level: "error", code: "PIECE_ON_WALL" });
    expect(f?.evidence?.position).toBe(positionString(classic, { ...s0, tiles }));
    expect(positionString(classic, s0)).toBe(
      "rnbqkbnr/pppppppp/......../......../......../......../PPPPPPPP/RNBQKBNR w 0",
    );
  });
});

describe("FR-VAL-9: badges", () => {
  const l3 = deepCheck(presetRules("camel_charge"));
  const l2 = quickCheck(presetRules("camel_charge"));
  it("FR-VAL-9: L3 on a preset passes every Certified criterion", () => {
    expect(l3.passed).toBe(true);
    expect(computeBadge({ l1Passed: true, l2, l3 }).badge).toBe("Certified");
  });
  it("FR-VAL-9: the ladder Unchecked → Quick-checked → Certified → Certified + Balanced", () => {
    expect(computeBadge({ l1Passed: false }).badge).toBe("None");
    expect(computeBadge({ l1Passed: true }).badge).toBe("Unchecked");
    expect(computeBadge({ l1Passed: true, l2 }).badge).toBe("Quick-checked");
    const balanced = { ...l3, level: "balanced" as const, passed: true, whiteScore: 0.52 };
    expect(computeBadge({ l1Passed: true, l2, l3, balanced }).badge).toBe("Certified + Balanced");
    expect(
      computeBadge({
        l1Passed: true,
        l2,
        l3,
        balanced: { ...balanced, passed: false, whiteScore: 0.7 },
      }).badge,
    ).toBe("Certified");
  });
  it("FR-VAL-9: a low decisive rate blocks Certified unless drawishByDesign", () => {
    const drawish: LevelReport = { ...l3, reachDecisiveRate: 0.1 };
    expect(computeBadge({ l1Passed: true, l2, l3: drawish }).badge).toBe("Quick-checked");
    expect(computeBadge({ l1Passed: true, l2, l3: drawish, drawishByDesign: true }).badge).toBe(
      "Certified",
    );
  });
  it("FR-VAL-9: Balanced: Medium vs Medium reports White's score", () => {
    const b = balancedCheck(presetRules("pocket_amazons"), { games: 4 });
    expect(b.whiteScore).toBeGreaterThanOrEqual(0);
    expect(b.whiteScore).toBeLessThanOrEqual(1);
    expect(b.metrics.games).toBe(4);
  });
});

describe("FR-VAL-10: determinism and the server spot check", () => {
  it("FR-VAL-10: the same seed gives identical games and metrics (time excluded)", () => {
    const a = quickCheck(classic);
    const b = quickCheck(classic);
    expect(a.games).toEqual(b.games);
    expect({ ...a.metrics, timePerPositionMs: 0 }).toEqual({ ...b.metrics, timePerPositionMs: 0 });
  });
  it("FR-VAL-10: the spot check accepts an honest report and catches a forged one", () => {
    const rules = presetRules("portal_garden");
    const report = deepCheck(rules, {
      counts: { randomGames: 20, botGames: 4, reachGames: 2, minPositions: 0 },
    });
    expect(spotCheck(rules, report, { count: 8, salt: 42 }).ok).toBe(true);
    const forged = {
      ...report,
      games: report.games.map((g) => ({ ...g, finalHash: "0000000000000000" })),
    };
    const r = spotCheck(rules, forged, { count: 3, salt: 7 });
    expect(r.ok).toBe(false);
    expect(r.mismatches).toHaveLength(3);
    expect(report.seed).toEqual(DEFAULT_SEED);
  });
});

describe("FR-VAL-11: workers and clean abort", () => {
  it("FR-VAL-11: Node worker_threads runs L2 and returns a report", async () => {
    const w = new Worker(new URL("../dist/worker/node-worker.js", import.meta.url));
    const reply = await new Promise<{ type: string; report: LevelReport }>((resolve, reject) => {
      w.once("message", resolve);
      w.once("error", reject);
      w.postMessage({ type: "validate", id: 1, level: "L2", spec: loadPreset("classic") });
    });
    await w.terminate();
    expect(reply.type).toBe("result");
    expect(reply.report.passed).toBe(true);
  });
  it("FR-VAL-11: setting the shared stop flag aborts an L3 run quickly and reports aborted", async () => {
    const w = new Worker(new URL("../dist/worker/node-worker.js", import.meta.url));
    const stopBuffer = new SharedArrayBuffer(4);
    const t0 = performance.now();
    const pending = new Promise<{ type: string; report: LevelReport }>((resolve, reject) => {
      w.once("message", resolve);
      w.once("error", reject);
    });
    w.postMessage({
      type: "validate",
      id: 2,
      level: "L3",
      spec: loadPreset("merge_masters"),
      stopBuffer,
    });
    setTimeout(() => Atomics.store(new Int32Array(stopBuffer), 0, 1), 200);
    const reply = await pending;
    await w.terminate();
    expect(reply.report.aborted).toBe(true);
    expect(reply.report.passed).toBe(false);
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

describe("FR-VAL-12: property (fast suite; 10,000 cases run in the CI deep job)", () => {
  it(`FR-VAL-12: ${process.env.RF_PROPERTY_RUNS ?? 500} generated specs × ≤ 100 plies keep every invariant`, () => {
    const runs = Number(process.env.RF_PROPERTY_RUNS ?? 500);
    const { compiled, plies } = runProperty(runs, 20261205);
    expect(compiled).toBeGreaterThanOrEqual(Math.floor(runs * 0.7));
    expect(plies).toBeGreaterThan(runs * 5);
  });
});

// Keep the replay helpers referenced (moves in evidence are engine notation).
export const _replay = (moves: string[]) => {
  let s = s0;
  for (const t of moves)
    s = applyMove(
      classic,
      s,
      legalMoves(classic, s).find((m) => moveToString(classic, m) === t) as Move,
    ).state;
  return s;
};
