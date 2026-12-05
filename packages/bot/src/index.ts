// @rf/bot (08): Easy / Medium / Hard. Pure: no clock unless one is injected, no Math.random.
import type { CompiledRules, GameState } from "@rf/engine";
import { LEVELS, type Level, type LevelConfig } from "./levels.js";
import { seeded } from "./rng.js";
import { easyMove, searchRoot, type SearchResult } from "./search.js";

export interface ChooseOptions {
  level: Level;
  /** "nodes" = deterministic node budget (validation, tests, benches); "time" = interactive. */
  mode?: "nodes" | "time";
  /** Seed for the evaluation noise; same seed + budget + state → same move (FR-BOT-7). */
  seed?: number;
  /** Override the level's node budget. */
  nodes?: number;
  /** Override the level's time budget (ms). */
  timeMs?: number;
  /** Clock for time mode (e.g. performance.now in a worker). Required for time mode. */
  now?: () => number;
  signal?: { readonly aborted: boolean };
  stopFlag?: Int32Array;
}

export function chooseMove(rules: CompiledRules, s: GameState, opts: ChooseOptions): SearchResult {
  const cfg: LevelConfig = LEVELS[opts.level];
  const rnd = seeded(opts.seed ?? 1);
  if (opts.level === "easy") return easyMove(rules, s, cfg, rnd);
  const timed = opts.mode === "time" && opts.now !== undefined;
  const start = timed && opts.now ? opts.now() : 0;
  return searchRoot(
    rules,
    s,
    cfg,
    {
      maxNodes: timed ? Infinity : (opts.nodes ?? cfg.nodes),
      deadline: timed ? start + (opts.timeMs ?? cfg.timeMs) : Infinity,
      now: opts.now,
      signal: opts.signal,
      stopFlag: opts.stopFlag,
    },
    rnd,
  );
}

export { LEVELS, type Level, type LevelConfig } from "./levels.js";
export { evaluate } from "./eval.js";
export { adaptiveDepth, hasRandomRules, WIN, type SearchResult } from "./search.js";
export const PACKAGE_NAME = "@rf/bot";
