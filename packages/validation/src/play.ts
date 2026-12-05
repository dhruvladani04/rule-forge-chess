import { chooseMove, type Level } from "@rf/bot";
import {
  applyMove,
  legalMoves,
  moveToString,
  outcome,
  stateHash,
  type CompiledRules,
  type GameState,
  type Move,
  type Outcome,
  type Seed,
} from "@rf/engine";
import { checkPosition, checkPositionDeep, checkTransition, type Violation } from "./invariants.js";
import { positionString, type Finding } from "./findings.js";

export interface Stop {
  signal?: { readonly aborted: boolean } | undefined;
  stopFlag?: Int32Array | undefined;
}
export const stopped = (st: Stop | undefined) =>
  Boolean(st?.signal?.aborted || (st?.stopFlag && Atomics.load(st.stopFlag, 0) !== 0));

export type Policy =
  | { kind: "random"; abilityRate: number }
  | { kind: "bot"; level: Level; nodes?: number }
  /** Reachability games (07, M3): a stronger bot on one side, a weaker one on the other. */
  | {
      kind: "duel";
      strongSide: 0 | 1;
      strong: { level: Level; nodes: number };
      weak: { level: Level };
    };

export interface GameRecord {
  index: number;
  policy: "random" | Level | "duel";
  moves: string[];
  result: Outcome | null;
  plies: number;
  positions: number;
  branching: number;
  abilityUses: number;
  triggerFires: Record<string, number>;
  abilitiesUsed: string[];
  finalHash: string;
  findings: Finding[];
  aborted: boolean;
}

/** Deterministic per-game seed derived from a base seed (07 §Determinism, spot check). */
export function gameSeed(base: Seed, index: number): Seed {
  return [
    (base[0] ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0,
    (base[1] + index) >>> 0,
    (base[2] ^ (index << 8)) >>> 0,
    (base[3] + Math.imul(index, 0x85ebca6b)) >>> 0,
  ];
}

/** mulberry32 for random play; never Math.random. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickRandom(moves: Move[], rnd: () => number, abilityRate: number): Move | undefined {
  const abilities = moves.filter((m) => m.kind === "ability");
  const normal = moves.filter((m) => m.kind !== "ability");
  let pool = normal.length ? normal : moves;
  if (abilities.length && rnd() < abilityRate) pool = abilities;
  else {
    const caps = pool.filter((m) => m.kind === "move" && m.captures.length > 0);
    if (caps.length && rnd() < 0.5) pool = caps;
  }
  return pool[Math.floor(rnd() * pool.length)];
}

/** Play one seeded game, checking invariants (FR-VAL-6). Deep checks every `deepEvery` positions. */
export function playGame(
  rules: CompiledRules,
  init: GameState,
  index: number,
  policy: Policy,
  opts: { maxPlies: number; deepEvery: number; stop?: Stop },
): GameRecord {
  const rnd = rng(init.rng[0] ^ index);
  const moves: string[] = [];
  const findings: Finding[] = [];
  let s = init;
  let positions = 0;
  let branching = 0;
  let abilityUses = 0;
  const abilitiesUsed = new Set<string>();
  let aborted = false;
  const report = (vs: Violation[], at: GameState) => {
    for (const v of vs) {
      if (findings.length >= 5) return;
      findings.push({
        level: "error",
        code: v.code,
        message: v.message,
        evidence: { moves: moves.slice(), position: positionString(rules, at) },
        fix: "ai",
      });
    }
  };
  for (let ply = 0; ply < opts.maxPlies && !s.result; ply++) {
    if (stopped(opts.stop)) {
      aborted = true;
      break;
    }
    const legal = legalMoves(rules, s);
    positions++;
    report(checkPosition(rules, s, legal), s);
    if (opts.deepEvery > 0 && positions % opts.deepEvery === 0)
      report(checkPositionDeep(rules, s), s);
    if (!legal.length) break;
    branching += legal.length;
    let m: Move | undefined;
    if (policy.kind === "random") m = pickRandom(legal, rnd, policy.abilityRate);
    else {
      const who =
        policy.kind === "bot"
          ? policy
          : s.sideToMove === policy.strongSide
            ? policy.strong
            : policy.weak;
      const nodes: number | undefined =
        "nodes" in who ? (who.nodes as number | undefined) : undefined;
      m =
        chooseMove(rules, s, {
          level: who.level,
          seed: index * 7919 + ply,
          ...(nodes ? { nodes } : {}),
        }).move ?? undefined;
    }
    if (!m) break;
    if (m.kind === "ability") {
      abilityUses++;
      abilitiesUsed.add(m.ability);
    }
    moves.push(moveToString(rules, m));
    const r = applyMove(rules, s, m, { trusted: true });
    report(checkTransition(s, r.state, r.events), r.state);
    s = r.state;
  }
  const triggerFires: Record<string, number> = {};
  for (const [id, [w, b]] of Object.entries(s.triggerCounts)) triggerFires[id] = w + b;
  return {
    index,
    policy: policy.kind === "bot" ? policy.level : policy.kind,
    moves,
    result: s.result ?? (aborted ? null : outcome(rules, s)),
    plies: s.ply,
    positions,
    branching,
    abilityUses,
    triggerFires,
    abilitiesUsed: [...abilitiesUsed],
    finalHash: stateHash(s),
    findings,
    aborted,
  };
}
