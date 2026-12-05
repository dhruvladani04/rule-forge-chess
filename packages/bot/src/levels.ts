export type Level = "easy" | "medium" | "hard";

export interface LevelConfig {
  /** Plies searched at most (adaptive depth may lower it). Easy is 1-ply. */
  maxDepth: number;
  /** Deterministic node budget (07 §Determinism). */
  nodes: number;
  /** Interactive time budget in ms (08 §Levels). */
  timeMs: number;
  quiescence: boolean;
  transposition: boolean;
  killers: boolean;
  aspiration: boolean;
  /** Abilities at the root (Medium/Hard only, FR-BOT-3). */
  abilities: boolean;
  /** Seeded evaluation noise in centipawns. */
  noise: number;
}

export const LEVELS: Record<Level, LevelConfig> = {
  easy: {
    maxDepth: 1,
    nodes: 0,
    timeMs: 50,
    quiescence: false,
    transposition: false,
    killers: false,
    aspiration: false,
    abilities: false,
    noise: 90,
  },
  medium: {
    maxDepth: 3,
    nodes: 3000,
    timeMs: 600,
    quiescence: true,
    transposition: false,
    killers: false,
    aspiration: false,
    abilities: true,
    noise: 0,
  },
  hard: {
    maxDepth: 10,
    nodes: 20000,
    timeMs: 1500,
    quiescence: true,
    transposition: true,
    killers: true,
    aspiration: true,
    abilities: true,
    noise: 0,
  },
};
