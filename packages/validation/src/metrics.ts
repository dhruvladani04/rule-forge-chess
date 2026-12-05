import type { CompiledRules } from "@rf/engine";
import type { GameRecord } from "./play.js";

/** 07 §Metrics reported (FR-VAL-7). Time is reported only, never compared. */
export interface Metrics {
  games: number;
  wins: [number, number];
  draws: Record<string, number>;
  unfinished: number;
  avgLength: number;
  p95Length: number;
  avgBranching: number;
  decisiveRate: number;
  /** (White wins − Black wins) / decisive games; 0 = balanced. */
  firstMoverAdvantage: number;
  abilityUses: number;
  triggerFires: Record<string, number>;
  /** Triggers and abilities that never fired/were never used. */
  deadRules: string[];
  positions: number;
  timePerPositionMs: number;
}

export function computeMetrics(rules: CompiledRules, games: GameRecord[], elapsedMs = 0): Metrics {
  const wins: [number, number] = [0, 0];
  const draws: Record<string, number> = {};
  let unfinished = 0;
  let branching = 0;
  let positions = 0;
  let abilityUses = 0;
  const triggerFires: Record<string, number> = {};
  const used = new Set<string>();
  for (const g of games) {
    if (!g.result) unfinished++;
    else if (g.result.winner === null) draws[g.result.reason] = (draws[g.result.reason] ?? 0) + 1;
    else wins[g.result.winner]++;
    branching += g.branching;
    positions += g.positions;
    abilityUses += g.abilityUses;
    for (const [id, n] of Object.entries(g.triggerFires))
      triggerFires[id] = (triggerFires[id] ?? 0) + n;
    for (const a of g.abilitiesUsed) used.add(a);
  }
  const lengths = games.map((g) => g.plies).sort((a, b) => a - b);
  const decisive = wins[0] + wins[1];
  const deadRules = [
    ...rules.triggers.filter((t) => !triggerFires[t.id]).map((t) => `trigger:${t.id}`),
    ...rules.abilities.filter((a) => !used.has(a.id)).map((a) => `ability:${a.id}`),
  ];
  return {
    games: games.length,
    wins,
    draws,
    unfinished,
    avgLength: lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : 0,
    p95Length: lengths[Math.min(lengths.length - 1, Math.floor(lengths.length * 0.95))] ?? 0,
    avgBranching: positions ? branching / positions : 0,
    decisiveRate: games.length ? decisive / games.length : 0,
    firstMoverAdvantage: decisive ? (wins[0] - wins[1]) / decisive : 0,
    abilityUses,
    triggerFires,
    deadRules,
    positions,
    timePerPositionMs: positions ? elapsedMs / positions : 0,
  };
}
