import { z } from "zod";
import { LIMITS } from "../core/limits.js";
import {
  ASSET_ID_RE,
  PieceId,
  PieceRef,
  Tag,
  TileKind,
  graphemeCount,
  maxKeys,
  ply,
  text,
} from "./common.js";

// Atom conditions (04 §Pieces). `not` nests at most LIMITS.notDepth (2) levels, built explicitly
// rather than with z.lazy so the JSON Schema stays finite and the depth limit is structural.
const BaseCondition = z.union([
  z.strictObject({ first_move: z.literal(true) }),
  z.strictObject({
    on_rank: z.union([z.int().min(1).max(16), z.array(z.int().min(1).max(16)).min(1).max(16)]),
  }),
  z.strictObject({ on_tile: TileKind }),
  z.strictObject({ ply_parity: z.enum(["odd", "even"]) }),
  z.strictObject({ has_tag: Tag }),
  z.strictObject({ min_ply: ply() }),
  z.strictObject({ adjacent_friend: PieceRef }),
]);
const NotOnce = z.union([BaseCondition, z.strictObject({ not: BaseCondition })]);
export const Condition = z.union([BaseCondition, z.strictObject({ not: NotOnce })]);

const Vector = z
  .tuple([z.int().min(-15).max(15), z.int().min(-15).max(15)])
  .refine(([dx, dy]) => dx !== 0 || dy !== 0, {
    message: "A movement vector cannot be [0, 0].",
    params: { code: "INVALID_VALUE" },
  });

export const Atom = z.object({
  kind: z.enum(["leap", "slide", "hop"]),
  vector: Vector,
  symmetry: z.enum(["none", "x", "y", "xy", "all"]).default("none"),
  mode: z.enum(["move", "capture", "both"]).default("both"),
  range: z.int().min(1).max(LIMITS.rangeMax).optional(),
  jump: z.boolean().default(false),
  pathClear: z.boolean().default(false),
  conditions: z.array(Condition).max(LIMITS.conditionsPerAtom).default([]),
  captureStyle: z.enum(["replace", "jump_over", "withdraw", "none"]).default("replace"),
});

export const PieceDef = z.object({
  name: text(LIMITS.nameChars).default(""),
  symbol: z
    .string()
    .min(1)
    .max(16)
    .refine((s) => graphemeCount(s) <= LIMITS.symbolGraphemes, {
      message: `A symbol is at most ${LIMITS.symbolGraphemes} characters.`,
      params: { code: "LIMIT_EXCEEDED" },
    })
    .optional(),
  icon: z.string().regex(ASSET_ID_RE).optional(),
  value: z.number().min(0).max(100).optional(),
  royal: z.boolean().default(false),
  tags: z.array(Tag).max(LIMITS.tags).default([]),
  moves: z.array(Atom).max(LIMITS.atomsPerPiece).default([]),
  immune: z
    .object({
      capturedBy: z.array(PieceId).max(LIMITS.pieceTypes).optional(),
      onTiles: z.array(TileKind).max(8).optional(),
    })
    .optional(),
  canPromote: z.boolean().optional(),
});

export const Pieces = z.record(PieceId, PieceDef).superRefine(maxKeys(LIMITS.pieceTypes));
