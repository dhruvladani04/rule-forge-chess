import { issue } from "../errors.js";
import { type NormalizeResult, normalize } from "../normalize.js";
import { migrateFromPrototype } from "./prototype.js";

export { migrateFromPrototype, type MigrationResult } from "./prototype.js";

/**
 * Bring any stored spec forward to v1 and normalize it (FR-SPEC-8, 04 §Versioning).
 * No specVersion + rows → prototype; 1 → as is; anything else is unsupported.
 */
export function migrate(input: unknown): NormalizeResult {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const raw = input as Record<string, unknown>;
    if (raw.specVersion === undefined && Array.isArray(raw.rows)) {
      const { spec, warnings } = migrateFromPrototype(raw);
      const result = normalize(spec);
      return { ...result, warnings: [...warnings, ...result.warnings] };
    }
    if (raw.specVersion !== undefined && raw.specVersion !== 1) {
      return {
        spec: null,
        errors: [
          issue(
            "UNSUPPORTED_VERSION",
            "specVersion",
            `specVersion ${String(raw.specVersion)} is not supported.`,
          ),
        ],
        warnings: [],
      };
    }
  }
  return normalize(input);
}
