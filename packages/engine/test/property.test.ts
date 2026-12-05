import fc from "fast-check";
import { normalize } from "@rf/spec";
import { arbitraryRuleSpec } from "@rf/spec/arbitrary";
import { describe, expect, it } from "vitest";
import {
  TILE,
  applyMove,
  compile,
  computeBoardKey,
  initialState,
  legalMoves,
  moveKey,
  royalsCapturable,
  stateFromJSON,
  stateHash,
  stateToJSON,
  type CompiledRules,
  type GameState,
} from "../src/index.js";

// 07 runtime invariants, checked at every position of random play on generated specs.
function checkInvariants(rules: CompiledRules, s: GameState): void {
  const board = s.board;
  for (const p of s.pieces) {
    if (!p) continue;
    expect(board[p.square], "board points back at every live piece").toBe(p.id);
    const bits = s.tiles[p.square] ?? 0;
    expect(rules.playable[p.square], "void squares stay empty").toBe(1);
    expect(bits & (TILE.wall | TILE.hazard), "nothing stands on a wall or hazard").toBe(0);
  }
  for (let sq = 0; sq < rules.size; sq++) {
    const id = board[sq] ?? -1;
    if (id >= 0) expect(s.pieces[id]?.square, "board entries reference live pieces").toBe(sq);
  }
  expect(s.boardKey, "incremental Zobrist matches recomputation").toEqual(
    computeBoardKey(rules, s),
  );
  const back = stateFromJSON(JSON.parse(JSON.stringify(stateToJSON(s))));
  expect(stateHash(back), "stateHash survives a JSON round trip").toBe(stateHash(s));

  const moves = legalMoves(rules, s);
  expect(legalMoves(rules, back).map(moveKey), "serialisation keeps legal moves").toEqual(
    moves.map(moveKey),
  );
  const table = s.phase ? (rules.phases.get(s.phase) ?? rules.base) : rules.base;
  for (const m of moves) {
    if (m.kind !== "move") continue;
    const mover = s.pieces[board[m.from] ?? -1];
    expect(mover?.side, "moves start on a piece of the side to move").toBe(s.sideToMove);
    expect(
      m.to >= 0 && m.to < rules.size && rules.playable[m.to] === 1,
      "moves land on the board",
    ).toBe(true);
    for (const c of m.captures) {
      expect(s.pieces[board[c] ?? -1]?.side, "no friendly capture").not.toBe(s.sideToMove);
    }
    if (table.checkEnforced) {
      const after = applyMove(rules, s, m, { trusted: true }).state;
      expect(
        royalsCapturable(rules, after, s.sideToMove),
        "no legal move leaves the own royal capturable",
      ).toBe(false);
    }
  }
}

/** The parts of a generated spec that makePlayable reshapes. */
interface GenSpec {
  board: { width: number; height: number; tiles: { at: string[] }[] };
  pieces: Record<string, { royal?: boolean }>;
  setup: { placement: { pieces: { at: string; piece: string; side: string }[] } };
  abilities: { kind: string; target?: string }[];
  rules: { type: string; enforce?: boolean }[];
  win?: unknown[];
}

/**
 * The generator guarantees schema-valid specs; engine compile adds semantic rules (07 §L1). Repair the
 * common semantic failures so most generated specs are actually played: both sides get a piece,
 * tiles under starting pieces are removed, swap targets a piece, and royal-dependent wins fall back
 * to elimination when a side lacks a royal.
 */
function makePlayable(raw: Record<string, unknown>): GenSpec {
  const spec = structuredClone(raw) as unknown as GenSpec;
  const list = spec.setup.placement.pieces;
  const ids = Object.keys(spec.pieces);
  const files = "abcdefgh";
  for (const side of ["white", "black"]) {
    if (!list.some((p) => p.side === side)) {
      const rank = side === "white" ? 1 : spec.board.height;
      for (let f = 0; f < spec.board.width; f++) {
        const at = `${files[f]}${rank}`;
        if (!list.some((p) => p.at === at)) {
          list.push({ at, piece: ids[0] as string, side });
          break;
        }
      }
    }
  }
  const occupied = new Set(list.map((p) => p.at));
  spec.board.tiles = spec.board.tiles.filter((t) => !t.at.some((a) => occupied.has(a)));
  for (const a of spec.abilities) if (a.kind === "swap") a.target = "enemy_piece";
  const royalSides = new Set(list.filter((p) => spec.pieces[p.piece]?.royal).map((p) => p.side));
  if (royalSides.size < 2) {
    spec.win = [{ eliminate: true }];
    spec.rules = spec.rules
      .filter((r) => r.type !== "check")
      .concat([{ type: "check", enforce: false }]);
  }
  return spec;
}

/** mulberry32 for picking moves. */
const rand = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

describe("FR-ENG-19/23: property tests on generated specs (07 invariants)", () => {
  it("FR-ENG-23: 400 generated specs × up to 100 random plies never throw and keep every invariant", () => {
    let compiled = 0;
    let plies = 0;
    fc.assert(
      fc.property(arbitraryRuleSpec(), fc.integer({ min: 1, max: 1e9 }), (raw, pickSeed) => {
        const n = normalize(makePlayable(raw));
        if (!n.spec)
          throw new Error(`generator produced an invalid spec: ${JSON.stringify(n.errors)}`);
        const c = compile(n.spec);
        if (!c.ok) return; // semantic compile errors (e.g. NO_ROYAL) are a valid outcome
        compiled++;
        const rules = c.value;
        let s = initialState(rules, [pickSeed, 7, 11, 13]);
        const rnd = rand(pickSeed);
        for (let ply = 0; ply < 100 && !s.result; ply++) {
          checkInvariants(rules, s);
          const moves = legalMoves(rules, s);
          if (!moves.length) break;
          const m = moves[Math.floor(rnd() * moves.length)];
          if (!m) break;
          s = applyMove(rules, s, m).state;
          plies++;
        }
        checkInvariants(rules, s);
      }),
      { numRuns: 400, seed: 20261203 },
    );
    // Coverage guards: the property must actually exercise the engine.
    expect(compiled).toBeGreaterThanOrEqual(300);
    expect(plies).toBeGreaterThanOrEqual(2500);
  }, 300_000);
});
