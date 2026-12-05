// @rf/validation (07): L1-L3, invariants, metrics, findings, badges, spot check.
export { checkL1, type L1Result } from "./l1.js";
export { checkPosition, checkPositionDeep, checkTransition, type Violation } from "./invariants.js";
export { positionString, type Finding } from "./findings.js";
export { playGame, gameSeed, type GameRecord, type Policy, type Stop } from "./play.js";
export { computeMetrics, type Metrics } from "./metrics.js";
export {
  quickCheck,
  deepCheck,
  balancedCheck,
  runOne,
  BUDGETS,
  DEFAULT_SEED,
  INDEX_BASE,
  type LevelReport,
} from "./levels.js";
export { computeBadge, type Badge } from "./badge.js";
export { spotCheck } from "./spotcheck.js";
export const PACKAGE_NAME = "@rf/validation";
