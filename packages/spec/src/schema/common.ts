import { z } from "zod";
import { LIMITS } from "../core/limits.js";

// Patterns from specs/04 §Design rules. Exported so error mapping can tell them apart.
export const ID_RE = /^[a-z][a-z0-9_]{0,23}$/;
export const PIECE_ID_RE = /^[A-Z][A-Z0-9]{0,3}$/;
export const SQUARE_RE = /^[a-p](1[0-6]|[1-9])$/;
export const TAG_RE = /^[a-z][a-z0-9_-]{0,23}$/;
export const PAIR_ID_RE = /^[a-z0-9][a-z0-9_]{0,23}$/;
export const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const Id = z.string().regex(ID_RE);
export const PieceId = z.string().regex(PIECE_ID_RE);
export const PieceRef = z.union([PieceId, z.literal("*")]);
export const Square = z.string().regex(SQUARE_RE);
export const Tag = z.string().regex(TAG_RE);
export const SquareList = z.array(Square).min(1).max(LIMITS.squaresPerList);

/** Plain text. normalize() strips control characters and truncates to `max` before parsing. */
export const text = (max: number) => z.string().max(max);
export const LABEL = text(LIMITS.labelChars).default("");

export const Side = z.enum(["white", "black"]);
export const SideOrAny = z.enum(["white", "black", "any"]);
export const TileKind = z.enum([
  "wall",
  "hazard",
  "portal",
  "promotion_zone",
  "slow",
  "shield",
  "spawn",
  "custom",
]);
export const ply = (max = 600) => z.int().min(0).max(max);

/** A collection-size limit on a record (Zod records have no .max()), reported as LIMIT_EXCEEDED. */
export const maxKeys =
  (max: number) =>
  (value: Record<string, unknown>, ctx: z.RefinementCtx): void => {
    const n = Object.keys(value).length;
    if (n > max) {
      ctx.addIssue({
        code: "custom",
        message: `At most ${max} entries are allowed (found ${n}).`,
        params: { code: "LIMIT_EXCEEDED", max },
      });
    }
  };

let segmenter: Intl.Segmenter | undefined;
/** User-perceived characters; falls back to code points where Intl.Segmenter is missing. */
export function graphemeCount(s: string): number {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    segmenter ??= new Intl.Segmenter("en", { granularity: "grapheme" });
    let n = 0;
    for (const _ of segmenter.segment(s)) n++;
    return n;
  }
  return Array.from(s).length;
}
