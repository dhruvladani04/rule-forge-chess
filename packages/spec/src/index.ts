// @rf/spec: the full API. The engine imports @rf/spec/core instead (Zod-free).
export * from "./core/index.js";
export { RuleSpecSchema } from "./schema/ruleSpec.js";
export { normalize, type NormalizeResult } from "./normalize.js";
export {
  ERROR_CODES,
  WARNING_CODES,
  type ErrorCode,
  type WarningCode,
  type SpecIssue,
} from "./errors.js";
export { migrate, migrateFromPrototype, type MigrationResult } from "./migrate/index.js";
export { PRESETS, loadPreset, type PresetInfo } from "./presets/index.js";
export { specDiff, type DiffEntry } from "./diff.js";
export { toJsonSchema } from "./jsonSchema.js";
export const PACKAGE_NAME = "@rf/spec";
