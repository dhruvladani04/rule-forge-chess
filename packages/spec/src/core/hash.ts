import { canonicalJSON } from "./canonical.js";
import { sha256 } from "./sha256.js";
import type { RuleSpec } from "./types.js";

/** Identifies a ruleset (04 §Hash). Pass a normalized spec so defaulted and explicit specs agree. */
export function specHash(spec: RuleSpec): string {
  return sha256(canonicalJSON(spec));
}
