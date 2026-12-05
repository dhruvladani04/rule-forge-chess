import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { migrate } from "@rf/spec";
import { describe, expect, it } from "vitest";
import {
  applyMove,
  compile,
  initialState,
  legalMoves,
  moveToString,
  perft,
  squareName,
} from "../src/index.js";
import type { CompiledRules, GameState } from "../src/index.js";
import { SEED } from "./helpers.js";

// Test-only: load the Stage 1 prototype (UMD scripts) in a sandbox. Product code never imports it.
type ProtoPiece = { t: string; s: 0 | 1 } | null;
interface ProtoState {
  b: ProtoPiece[];
  res: unknown;
}
interface ProtoMove {
  f: number;
  t: number;
  pr?: string;
  ab?: string;
}
interface ProtoEngine {
  compile(raw: unknown): {
    ok: boolean;
    C: { W: number; H: number; abById: Record<string, { kind: string }> };
  };
  initState(C: unknown): ProtoState;
  genMoves(C: unknown, st: ProtoState, o?: { abilities?: boolean }): ProtoMove[];
  applyMove(C: unknown, st: ProtoState, m: ProtoMove): ProtoState;
  perft(C: unknown, st: ProtoState, d: number): number;
}
const load = <T>(file: string): T => {
  const sandbox = { module: { exports: {} as unknown } };
  runInNewContext(
    readFileSync(new URL(`../../../prototype/${file}`, import.meta.url), "utf8"),
    sandbox,
  );
  return sandbox.module.exports as T;
};
const RF = load<ProtoEngine>("engine.js");
const RFP = load<{ PRESETS: { id: string; make: () => unknown }[] }>("presets.js");

/** Deterministic test RNG (mulberry32), independent of both engines. */
function rand(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function setup(id: string) {
  const raw = RFP.PRESETS.find((p) => p.id === id)?.make();
  const proto = RF.compile(raw);
  const spec = migrate(raw).spec;
  if (!proto.ok || !spec) throw new Error(`${id} failed to load`);
  const c = compile(spec);
  if (!c.ok) throw new Error(JSON.stringify(c.errors));
  return { C: proto.C, rules: c.value };
}

function protoMoveText(
  C: { W: number; H: number; abById: Record<string, { kind: string }> },
  m: ProtoMove,
): string {
  const sq = (i: number) => `${String.fromCharCode(97 + (i % C.W))}${C.H - Math.floor(i / C.W)}`;
  if (m.ab) return C.abById[m.ab]?.kind === "undo" ? `@${m.ab}` : `@${m.ab} ${sq(m.f)}>${sq(m.t)}`;
  return `${sq(m.f)}${sq(m.t)}${m.pr ? `=${m.pr}` : ""}`;
}

function boardsMatch(
  C: { W: number; H: number },
  st: ProtoState,
  rules: CompiledRules,
  s: GameState,
): string | null {
  for (let i = 0; i < C.W * C.H; i++) {
    const name = `${String.fromCharCode(97 + (i % C.W))}${C.H - Math.floor(i / C.W)}`;
    const a = st.b[i];
    const idx = (C.H - 1 - Math.floor(i / C.W)) * C.W + (i % C.W);
    const id = s.board[idx] ?? -1;
    const b = id >= 0 ? s.pieces[id] : null;
    const pa = a ? `${a.t}${a.s}` : "-";
    const pb = b ? `${b.type}${b.side}` : "-";
    if (pa !== pb) return `${name}: prototype ${pa}, v1 ${pb} (${squareName(idx, rules.width)})`;
  }
  return null;
}

const IDS = ["classic", "camel", "shift", "garden", "amazon"];
const POSITIONS_PER_PRESET = 220; // 5 × 220 = 1,100 positions (≥ 1,000, 05 §Parity)

describe("FR-ENG-24: prototype parity", () => {
  for (const id of IDS) {
    it(`FR-ENG-24: ${id}: identical legal move sets and boards over ${POSITIONS_PER_PRESET} random positions`, () => {
      const { C, rules } = setup(id);
      const rnd = rand(IDS.indexOf(id) + 11);
      let positions = 0;
      let games = 0;
      while (positions < POSITIONS_PER_PRESET) {
        games++;
        let st = RF.initState(C);
        let s = initialState(rules, SEED);
        for (let ply = 0; ply < 120 && positions < POSITIONS_PER_PRESET; ply++) {
          // The prototype keeps generating moves after a result; a finished game ends the comparison.
          if (st.res) {
            const winner = (st.res as { w: number | null }).w;
            expect(s.result?.winner ?? null, `${id}: same winner`).toBe(winner);
            break;
          }
          const protoMoves = RF.genMoves(C, st)
            .map((m) => protoMoveText(C, m))
            .sort();
          const v1 = legalMoves(rules, s)
            .map((m) => moveToString(rules, m))
            .sort();
          expect(v1, `${id} game ${games} ply ${ply}`).toEqual([...new Set(protoMoves)]);
          positions++;
          if (!v1.length) break;
          const pick = v1[Math.floor(rnd() * v1.length)] as string;
          const pm = RF.genMoves(C, st).find((m) => protoMoveText(C, m) === pick);
          const vm = legalMoves(rules, s).find((m) => moveToString(rules, m) === pick);
          if (!pm || !vm) throw new Error(`move ${pick} missing`);
          st = RF.applyMove(C, st, pm);
          s = applyMove(rules, s, vm).state;
          expect(boardsMatch(C, st, rules, s), `${id} after ${pick}`).toBeNull();
          expect(Boolean(s.result), `${id}: both engines agree whether ${pick} ends the game`).toBe(
            Boolean(st.res),
          );
        }
      }
    });
  }

  for (const id of IDS) {
    it(`FR-ENG-24: ${id}: perft d1-d3 equals the prototype's`, () => {
      const { C, rules } = setup(id);
      const st = RF.initState(C);
      const s = initialState(rules, SEED);
      for (const d of [1, 2, 3]) expect(perft(rules, s, d), `${id} d${d}`).toBe(RF.perft(C, st, d));
    });
  }
});
