import { z } from "zod";
import { LIMITS } from "../core/limits.js";
import { Id, PAIR_ID_RE, PieceId, Side, SideOrAny, Square, TileKind } from "./common.js";

export const TileDef = z.object({
  id: Id.optional(),
  at: z.array(Square).min(1).max(LIMITS.squaresPerTile),
  kind: TileKind,
  pairId: z.string().regex(PAIR_ID_RE).optional(),
  owner: SideOrAny.default("any"),
});

const side = z.int().min(LIMITS.boardMin).max(LIMITS.boardMax);

export const Board = z.object({
  width: side.default(8),
  height: side.default(8),
  // "." playable, " " void. Size against width/height is checked in references (MASK_SIZE_MISMATCH).
  mask: z
    .array(z.string().regex(/^[. ]{1,16}$/))
    .max(LIMITS.boardMax)
    .optional(),
  tiles: z.array(TileDef).max(LIMITS.tiles).default([]),
});

// Row strings: uppercase white, lowercase black, "." empty; top row is black's back rank.
const PlacementRows = z.array(z.string().regex(/^[A-Za-z.]{1,16}$/)).max(LIMITS.boardMax);
const PlacementList = z.object({
  pieces: z.array(z.object({ at: Square, piece: PieceId, side: Side })).max(LIMITS.setupPieces),
});

export const Setup = z.object({
  placement: z.union([PlacementRows, PlacementList]).default({ pieces: [] }),
  mirror: z.enum(["rotate", "reflect", "none"]).optional(),
  random: z
    .object({ kind: z.literal("chess960_like"), seedPolicy: z.literal("per_game") })
    .optional(),
});

export const TurnRules = z.object({
  movesPerTurn: z.int().min(1).max(LIMITS.movesPerTurnMax).default(1),
  mustCapture: z.boolean().default(false),
  passAllowed: z.boolean().default(false),
  firstTurnMoves: z.int().min(1).max(LIMITS.movesPerTurnMax).optional(),
});
