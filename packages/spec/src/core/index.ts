// @rf/spec/core: Zod-free. The engine imports only this (decided M1, 2026-12-03).
export { LIMITS, SPEC_VERSION } from "./limits.js";
export { canonicalJSON } from "./canonical.js";
export { sha256, utf8 } from "./sha256.js";
export { specHash } from "./hash.js";
export { effectiveRules, type EffectiveRules } from "./effective.js";
export type * from "./types.js";
