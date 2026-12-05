import { initialState, type CompiledRules, type Seed } from "@rf/engine";
import type { Finding } from "./findings.js";
import { computeMetrics, type Metrics } from "./metrics.js";
import { gameSeed, playGame, stopped, type GameRecord, type Policy, type Stop } from "./play.js";

export const DEFAULT_SEED: Seed = [0x5eed1234, 0x0badf00d, 0x13572468, 0x2468ace0];

/** Budgets from 07 §As built in M3. */
export const BUDGETS = {
  quick: { games: 16, maxPlies: 100, deepEvery: 10 },
  deep: {
    randomGames: 200,
    botGames: 50,
    /** Medium (400 nodes) vs Easy to the variant's own maxPlies; the decisive rate comes from these (M3). */
    reachGames: 20,
    reachNodes: 400,
    maxPlies: 150,
    deepEvery: 10,
    minPositions: 10_000,
    fuzzPlies: 60,
    fuzzAbilityRate: 0.5,
  },
  balanced: { games: 100, nodes: 1500, maxPlies: 300 },
} as const;

export type GameKind = "random" | "bot" | "fuzz" | "reach";

export interface LevelReport {
  level: "L2" | "L3" | "balanced";
  passed: boolean;
  aborted: boolean;
  /** Over random and bot games (07 §Metrics). */
  metrics: Metrics;
  findings: Finding[];
  /** Per-game results the server spot check can re-run (FR-VAL-10). */
  games: {
    index: number;
    kind: GameKind;
    result: GameRecord["result"];
    finalHash: string;
    plies: number;
  }[];
  fuzzPositions: number;
  /** Every position checked, across all game kinds (Certified needs ≥ 10,000). */
  positions: number;
  /** Share of reachability games (Medium vs Easy) with a winner; used for Certified (07). */
  reachDecisiveRate: number;
  seed: Seed;
}

interface RunOpts {
  seed?: Seed;
  stop?: Stop;
  now?: () => number;
}

function finish(
  rules: CompiledRules,
  level: LevelReport["level"],
  records: { rec: GameRecord; kind: GameKind }[],
  seed: Seed,
  elapsed: number,
  fuzzPositions = 0,
  stop?: Stop,
): LevelReport {
  const findings = records.flatMap((r) => r.rec.findings).slice(0, 20);
  // A stop between games leaves no aborted game record, so ask the stop control as well.
  const aborted = records.some((r) => r.rec.aborted) || stopped(stop);
  const played = records.filter((r) => r.kind === "random" || r.kind === "bot").map((r) => r.rec);
  const reach = records.filter((r) => r.kind === "reach");
  const reachDecisiveRate = reach.length
    ? reach.filter((r) => r.rec.result && r.rec.result.winner !== null).length / reach.length
    : 0;
  return {
    level,
    passed: !aborted && findings.every((f) => f.level !== "error"),
    aborted,
    metrics: computeMetrics(rules, played, elapsed),
    findings,
    games: records.map((r) => ({
      index: r.rec.index,
      kind: r.kind,
      result: r.rec.result,
      finalHash: r.rec.finalHash,
      plies: r.rec.plies,
    })),
    fuzzPositions,
    positions: records.reduce((n, r) => n + r.rec.positions, 0),
    reachDecisiveRate,
    seed,
  };
}

/** Game index ranges keep every game's seed distinct across kinds (the spot check replays by index). */
export const INDEX_BASE = {
  random: 0,
  bot: 10_000,
  fuzz: 20_000,
  balanced: 30_000,
  reach: 40_000,
} as const;

/** One deterministic L3 game by kind and index (also used by the spot check). */
export function runOne(
  rules: CompiledRules,
  kind: GameKind,
  index: number,
  seed: Seed,
  stop?: Stop,
): GameRecord {
  const b = BUDGETS.deep;
  const policy: Policy =
    kind === "bot"
      ? { kind: "bot", level: "easy" }
      : kind === "reach"
        ? {
            kind: "duel",
            strongSide: (index % 2) as 0 | 1,
            strong: { level: "medium", nodes: b.reachNodes },
            weak: { level: "easy" },
          }
        : { kind: "random", abilityRate: kind === "fuzz" ? b.fuzzAbilityRate : 0.05 };
  const maxPlies =
    kind === "fuzz" ? b.fuzzPlies : kind === "reach" ? rules.spec.draw.maxPlies : b.maxPlies;
  return playGame(rules, initialState(rules, gameSeed(seed, index)), index, policy, {
    maxPlies,
    deepEvery: b.deepEvery,
    ...(stop ? { stop } : {}),
  });
}

/** L2 quick check: 16 seeded random games, ≤ 100 plies (07). */
export function quickCheck(rules: CompiledRules, opts: RunOpts = {}): LevelReport {
  const seed = opts.seed ?? DEFAULT_SEED;
  const t0 = opts.now?.() ?? 0;
  const q = BUDGETS.quick;
  const records: { rec: GameRecord; kind: GameKind }[] = [];
  for (let i = 0; i < q.games && !stopped(opts.stop); i++) {
    const rec = playGame(
      rules,
      initialState(rules, gameSeed(seed, i)),
      i,
      { kind: "random", abilityRate: 0.05 },
      {
        maxPlies: q.maxPlies,
        deepEvery: q.deepEvery,
        ...(opts.stop ? { stop: opts.stop } : {}),
      },
    );
    records.push({ rec, kind: "random" });
  }
  return finish(rules, "L2", records, seed, (opts.now?.() ?? 0) - t0, 0, opts.stop);
}

/** L3 deep check: 200 random + 50 Easy bot + 20 reachability games + fuzz to ≥ 10k positions (07). */
export function deepCheck(
  rules: CompiledRules,
  opts: RunOpts & {
    counts?: {
      randomGames?: number;
      botGames?: number;
      reachGames?: number;
      minPositions?: number;
    };
  } = {},
): LevelReport {
  const seed = opts.seed ?? DEFAULT_SEED;
  const t0 = opts.now?.() ?? 0;
  const b = BUDGETS.deep;
  const plan: [GameKind, number][] = [
    ["random", opts.counts?.randomGames ?? b.randomGames],
    ["bot", opts.counts?.botGames ?? b.botGames],
    ["reach", opts.counts?.reachGames ?? b.reachGames],
  ];
  const minPositions = opts.counts?.minPositions ?? b.minPositions;
  const records: { rec: GameRecord; kind: GameKind }[] = [];
  let positions = 0;
  for (const [kind, count] of plan) {
    for (let i = 0; i < count && !stopped(opts.stop); i++) {
      const rec = runOne(rules, kind, INDEX_BASE[kind] + i, seed, opts.stop);
      positions += rec.positions;
      records.push({ rec, kind });
    }
  }
  // Fuzz until enough positions were checked, and at least one fuzz walk always runs.
  let fuzzPositions = 0;
  for (
    let i = 0;
    (positions < minPositions || fuzzPositions === 0) && !stopped(opts.stop) && i < 5000;
    i++
  ) {
    const rec = runOne(rules, "fuzz", INDEX_BASE.fuzz + i, seed, opts.stop);
    positions += rec.positions;
    fuzzPositions += rec.positions;
    records.push({ rec, kind: "fuzz" });
    if (rec.positions === 0) break;
  }
  return finish(rules, "L3", records, seed, (opts.now?.() ?? 0) - t0, fuzzPositions, opts.stop);
}

/** Balanced (07): Medium vs Medium on a fixed node budget; White's score within 40-60%. */
export function balancedCheck(
  rules: CompiledRules,
  opts: RunOpts & { games?: number } = {},
): LevelReport & { whiteScore: number } {
  const seed = opts.seed ?? DEFAULT_SEED;
  const t0 = opts.now?.() ?? 0;
  const bb = BUDGETS.balanced;
  const games = opts.games ?? bb.games;
  const records: { rec: GameRecord; kind: GameKind }[] = [];
  for (let i = 0; i < games && !stopped(opts.stop); i++) {
    const index = INDEX_BASE.balanced + i;
    const rec = playGame(
      rules,
      initialState(rules, gameSeed(seed, index)),
      index,
      { kind: "bot", level: "medium", nodes: bb.nodes },
      {
        maxPlies: bb.maxPlies,
        deepEvery: 0,
        ...(opts.stop ? { stop: opts.stop } : {}),
      },
    );
    records.push({ rec, kind: "bot" });
  }
  const report = finish(rules, "balanced", records, seed, (opts.now?.() ?? 0) - t0, 0, opts.stop);
  const m = report.metrics;
  const draws = Object.values(m.draws).reduce((a, b) => a + b, 0) + m.unfinished;
  const whiteScore = m.games ? (m.wins[0] + draws / 2) / m.games : 0.5;
  return { ...report, passed: report.passed && whiteScore >= 0.4 && whiteScore <= 0.6, whiteScore };
}
