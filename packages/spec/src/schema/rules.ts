import { z } from "zod";
import { LIMITS } from "../core/limits.js";
import { PieceId, PieceRef, Side, Square, SquareList } from "./common.js";

// Static rules (04 §Static rules). capture_count_limit was "reserved" and is not in v1.
export const Rule = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("promotion"),
    pieces: z.array(PieceId).min(1).max(LIMITS.pieceTypes),
    to: z.array(PieceId).min(1).max(LIMITS.promotionTargets),
    zone: z.enum(["far_rank", "tiles"]).default("far_rank"),
  }),
  z.object({ type: z.literal("check"), enforce: z.boolean().default(true) }),
  z.object({ type: z.literal("castling"), royal: PieceId, partner: PieceId }),
  z.object({
    type: z.literal("en_passant"),
    pieces: z.array(PieceId).min(1).max(LIMITS.pieceTypes),
  }),
]);

// Win conditions (04 §Win and draw). Key-tagged; unit variants use `true`, e.g. { "checkmate": true }.
export const WinCondition = z.union([
  z.strictObject({ capture_royal: z.literal(true) }),
  z.strictObject({ checkmate: z.literal(true) }),
  z.strictObject({ eliminate: z.literal(true) }),
  z.strictObject({
    reach: z.object({ piece: PieceRef, zone: z.union([z.literal("far_rank"), SquareList]) }),
  }),
  z.strictObject({ capture_count: z.int().min(1).max(256) }),
  z.strictObject({
    control: z.object({
      squares: z.array(Square).min(1).max(LIMITS.squaresPerList),
      turns: z.int().min(1).max(100),
      piece: PieceRef.default("*"), // Q16: which pieces count as controlling
    }),
  }),
  z.strictObject({
    survive: z.object({ side: Side, plies: z.int().min(1).max(LIMITS.maxPliesMax) }),
  }),
  z.strictObject({ last_piece_standing: PieceId }),
]);

export const DrawRules = z.object({
  maxPlies: z.int().min(LIMITS.maxPliesMin).max(LIMITS.maxPliesMax).default(LIMITS.maxPliesDefault),
  repetition: z.int().min(2).max(10).nullable().default(LIMITS.repetitionDefault),
  noMoves: z.enum(["draw", "lose"]).default("draw"),
  stalemate: z.enum(["draw", "lose"]).default("draw"),
});
