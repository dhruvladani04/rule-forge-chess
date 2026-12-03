import { LIMITS } from "./core/limits.js";
import { utf8 } from "./core/sha256.js";
import { type SpecIssue, formatPath, fromZod, issue, warning } from "./errors.js";
import { checkReferences } from "./references.js";
import { type RuleSpec, RuleSpecSchema } from "./schema/ruleSpec.js";

export interface NormalizeResult {
  /** The canonical, defaulted spec; null whenever there are errors. */
  spec: RuleSpec | null;
  errors: SpecIssue[];
  warnings: SpecIssue[];
}

// C0/C1 controls plus bidi overrides/isolates, which can disguise text (13 §Web).
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;
// Text fields are found by key name; IDs and enums never use these names.
const TEXT_CAPS: Record<string, number> = {
  name: LIMITS.nameChars,
  description: LIMITS.descriptionChars,
  label: LIMITS.labelChars,
  text: LIMITS.messageChars,
};

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function sanitise(
  value: unknown,
  path: PropertyKey[],
  key: string | undefined,
  warnings: SpecIssue[],
): unknown {
  if (typeof value === "string") {
    let s = value.replace(CONTROL_RE, "");
    if (s !== value)
      warnings.push(
        warning("TEXT_SANITISED", formatPath(path), "Control characters were removed."),
      );
    const cap = key !== undefined ? TEXT_CAPS[key] : undefined;
    if (cap !== undefined) {
      const chars = Array.from(s); // code points, so a surrogate pair is never split
      if (chars.length > cap) {
        s = chars.slice(0, cap).join("");
        warnings.push(
          warning("TEXT_TRUNCATED", formatPath(path), `Shortened to ${cap} characters.`),
        );
      }
    }
    return s;
  }
  if (Array.isArray(value))
    return value.map((v, i) => sanitise(v, [...path, i], undefined, warnings));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = sanitise(v, [...path, k], k, warnings);
    return out;
  }
  return value;
}

/** Report keys present in the input but dropped by the schema (Zod strips them silently). */
function strippedKeys(
  input: unknown,
  output: unknown,
  path: PropertyKey[],
  warnings: SpecIssue[],
): void {
  if (Array.isArray(input) && Array.isArray(output)) {
    input.forEach((v, i) => strippedKeys(v, output[i], [...path, i], warnings));
  } else if (isPlainObject(input) && isPlainObject(output)) {
    for (const k of Object.keys(input)) {
      if (!(k in output)) {
        warnings.push(
          warning(
            "UNKNOWN_KEY_STRIPPED",
            formatPath([...path, k]),
            `Unknown field "${k}" was ignored.`,
          ),
        );
      } else strippedKeys(input[k], output[k], [...path, k], warnings);
    }
  }
}

/** Validate and canonicalise any input into a RuleSpec v1 (FR-SPEC-6). Never throws. */
export function normalize(input: unknown): NormalizeResult {
  const warnings: SpecIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      spec: null,
      errors: [issue("NOT_AN_OBJECT", "", "The rule spec must be a JSON object.")],
      warnings,
    };
  }
  let bytes: number;
  try {
    bytes = utf8(JSON.stringify(input)).length;
  } catch {
    return {
      spec: null,
      errors: [issue("INVALID_TYPE", "", "The rule spec must be plain JSON.")],
      warnings,
    };
  }
  if (bytes > LIMITS.specBytes) {
    return {
      spec: null,
      errors: [
        issue(
          "SPEC_TOO_LARGE",
          "",
          `The spec is ${bytes} bytes; the limit is ${LIMITS.specBytes}.`,
        ),
      ],
      warnings,
    };
  }
  const clean = sanitise(input, [], undefined, warnings);
  const parsed = RuleSpecSchema.safeParse(clean);
  if (!parsed.success) return { spec: null, errors: fromZod(parsed.error.issues), warnings };
  strippedKeys(clean, parsed.data, [], warnings);
  const errors = checkReferences(parsed.data);
  return { spec: errors.length ? null : parsed.data, errors, warnings };
}
