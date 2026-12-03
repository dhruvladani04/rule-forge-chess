import { z } from "zod";
import { RuleSpecSchema } from "./schema/ruleSpec.js";

/**
 * JSON Schema for RuleSpec v1 (FR-SPEC-5), used by the AI compiler for structured output.
 * Input mode: fields with defaults are optional, as a model may omit them. Cross-reference
 * checks (references.ts) cannot be expressed in JSON Schema, so normalize() stays the authority.
 */
export function toJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(RuleSpecSchema, { io: "input", unrepresentable: "any" }) as Record<
    string,
    unknown
  >;
}
