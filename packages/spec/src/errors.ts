import type { z } from "zod";
import { SQUARE_RE } from "./schema/common.js";

export const ERROR_CODES = [
  // Schema
  "NOT_AN_OBJECT",
  "SPEC_TOO_LARGE",
  "INVALID_TYPE",
  "INVALID_VALUE",
  "OUT_OF_RANGE",
  "LIMIT_EXCEEDED",
  "INVALID_ID",
  "INVALID_SQUARE",
  "UNKNOWN_KEY",
  // References and board-aware checks
  "UNKNOWN_PIECE",
  "UNKNOWN_ABILITY",
  "UNKNOWN_PHASE",
  "UNKNOWN_TILE",
  "DUPLICATE_ID",
  "DUPLICATE_SQUARE",
  "PLACEMENT_MULTICHAR_ID",
  "PLACEMENT_SIZE_MISMATCH",
  "MASK_SIZE_MISMATCH",
  "SQUARE_OFF_BOARD",
  "PORTAL_UNPAIRED",
  // Versions
  "UNSUPPORTED_VERSION",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const WARNING_CODES = [
  "UNKNOWN_KEY_STRIPPED",
  "TEXT_SANITISED",
  "TEXT_TRUNCATED",
  "MIGRATION_NOTE",
] as const;
export type WarningCode = (typeof WARNING_CODES)[number];

/** Structured issue shared by the editor and the AI repair loop (04 FR-SPEC-6, 05). */
export interface SpecIssue<C extends string = ErrorCode | WarningCode> {
  code: C;
  /** Dotted path into the spec, e.g. "pieces.P.moves.0.vector". Empty for the whole spec. */
  path: string;
  message: string;
  hint: string;
}

export const formatPath = (path: readonly PropertyKey[]): string => path.map(String).join(".");

const HINTS: Record<ErrorCode, string> = {
  NOT_AN_OBJECT: "Send the rule spec as a JSON object.",
  SPEC_TOO_LARGE: "Specs are capped at 64 KB. Remove unused pieces, triggers or phases.",
  INVALID_TYPE: "Use the type the schema expects at this path.",
  INVALID_VALUE: "Use one of the allowed values for this field.",
  OUT_OF_RANGE: "Pick a number inside the allowed range.",
  LIMIT_EXCEEDED: "Remove entries until the list is within its limit (specs/04 §Limits).",
  INVALID_ID:
    "Rule, trigger and ability ids are lowercase (a-z, 0-9, _). Piece ids are one uppercase letter, or up to 4 uppercase letters/digits.",
  INVALID_SQUARE: 'Squares are algebraic: file a-p then rank 1-16, e.g. "e4" or "j10".',
  UNKNOWN_KEY: "Remove fields the schema does not define.",
  UNKNOWN_PIECE: "Define the piece in `pieces`, or reference an existing piece id.",
  UNKNOWN_ABILITY: "Reference an ability id defined in `abilities`.",
  UNKNOWN_PHASE: "Reference a phase id defined in `phases`.",
  UNKNOWN_TILE: "Give the tile an `id` in `board.tiles`, or reference an existing one.",
  DUPLICATE_ID: "Every id in this list must be unique.",
  DUPLICATE_SQUARE: "Place at most one piece per square.",
  PLACEMENT_MULTICHAR_ID:
    "Piece ids longer than one letter need the list form: setup.placement = { pieces: [...] }.",
  PLACEMENT_SIZE_MISMATCH:
    "Use one row string per board rank, each exactly board.width characters.",
  MASK_SIZE_MISMATCH: "Use one mask row per board rank, each exactly board.width characters.",
  SQUARE_OFF_BOARD:
    "Use a square inside board.width × board.height that is not a void cell of the mask.",
  PORTAL_UNPAIRED: "Each portal pairId must cover exactly two squares.",
  UNSUPPORTED_VERSION:
    "Only specVersion 1 and prototype specs (no specVersion, with rows) are supported.",
};
const WARNING_HINTS: Record<WarningCode, string> = {
  UNKNOWN_KEY_STRIPPED: "This field is not part of RuleSpec v1 and was ignored.",
  TEXT_SANITISED: "Control characters are not allowed in text and were removed.",
  TEXT_TRUNCATED: "The text was longer than its limit and was shortened.",
  MIGRATION_NOTE: "Review the migrated spec; behaviour is preserved where possible.",
};

export function issue(code: ErrorCode, path: string, message: string): SpecIssue {
  return { code, path, message, hint: HINTS[code] };
}
export function warning(code: WarningCode, path: string, message: string): SpecIssue {
  return { code, path, message, hint: WARNING_HINTS[code] };
}

const isErrorCode = (c: unknown): c is ErrorCode =>
  typeof c === "string" && (ERROR_CODES as readonly string[]).includes(c);

/** Map Zod issues onto our codes. Unions pick the branch that got furthest, for useful messages. */
export function fromZod(
  issues: readonly z.core.$ZodIssue[],
  prefix: readonly PropertyKey[] = [],
): SpecIssue[] {
  const out: SpecIssue[] = [];
  for (const i of issues) {
    const path = [...prefix, ...i.path];
    const at = formatPath(path);
    switch (i.code) {
      case "invalid_type":
        out.push(issue("INVALID_TYPE", at, i.message));
        break;
      case "too_big":
      case "too_small":
        if (i.origin === "array" || i.origin === "set") {
          out.push(issue(i.code === "too_big" ? "LIMIT_EXCEEDED" : "INVALID_VALUE", at, i.message));
        } else if (i.origin === "string") {
          out.push(issue(i.code === "too_big" ? "LIMIT_EXCEEDED" : "INVALID_VALUE", at, i.message));
        } else {
          out.push(issue("OUT_OF_RANGE", at, i.message));
        }
        break;
      case "invalid_format": {
        const pattern = "pattern" in i ? String(i.pattern) : "";
        out.push(
          issue(pattern === String(SQUARE_RE) ? "INVALID_SQUARE" : "INVALID_ID", at, i.message),
        );
        break;
      }
      case "invalid_key":
        out.push(issue("INVALID_ID", at, `Invalid key "${String(path[path.length - 1])}".`));
        break;
      case "unrecognized_keys":
        out.push(issue("UNKNOWN_KEY", at, i.message));
        break;
      case "invalid_union": {
        // Pick the branch whose deepest issue path is longest: the branch the author was writing.
        const branches = i.errors;
        let best: readonly z.core.$ZodIssue[] | undefined;
        let bestDepth = -1;
        for (const b of branches) {
          const depth = Math.max(
            -1,
            ...b.map((x) => (x.code === "unrecognized_keys" ? -1 : x.path.length)),
          );
          if (depth > bestDepth) {
            bestDepth = depth;
            best = b;
          }
        }
        if (best && bestDepth > 0) out.push(...fromZod(best, path));
        else out.push(issue("INVALID_VALUE", at, i.message));
        break;
      }
      case "custom": {
        const code = (i.params as { code?: unknown } | undefined)?.code;
        out.push(issue(isErrorCode(code) ? code : "INVALID_VALUE", at, i.message));
        break;
      }
      default:
        out.push(issue("INVALID_VALUE", at, i.message));
    }
  }
  return out;
}
