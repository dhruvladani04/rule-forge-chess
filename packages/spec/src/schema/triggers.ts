import { z } from "zod";
import { LIMITS } from "../core/limits.js";
import {
  Id,
  LABEL,
  PieceId,
  PieceRef,
  Side,
  SideOrAny,
  SquareList,
  TileKind,
  ply,
  text,
} from "./common.js";

const count = z.int().min(0).max(LIMITS.setupPieces);
const PieceCount = z.object({
  side: Side,
  piece: PieceId.optional(),
  lte: count.optional(),
  gte: count.optional(),
});

// Events (04 §Triggers). Key-tagged; unit events use `true`.
export const Event = z.union([
  z.strictObject({ every_plies: z.int().min(1).max(LIMITS.maxPliesMax), offset: ply().optional() }),
  z.strictObject({ on_capture: z.object({ by: PieceRef.optional(), of: PieceRef.optional() }) }),
  z.strictObject({ on_move: z.object({ piece: PieceRef.optional() }) }),
  z.strictObject({ on_enter_tile: z.object({ kind: TileKind, tile: Id.optional() }) }),
  z.strictObject({ on_promote: z.literal(true) }),
  z.strictObject({ on_piece_count: PieceCount }),
  z.strictObject({ on_turn_start: z.literal(true) }),
  z.strictObject({
    on_piece_lost: z.object({
      piece: PieceRef.optional(),
      side: SideOrAny.default("any"),
      cause: z
        .array(z.enum(["capture", "hazard", "effect"]))
        .min(1)
        .max(3)
        .optional(),
    }),
  }),
]);

export const TriggerCondition = z.union([
  z.strictObject({ side_to_move: Side }),
  z.strictObject({ piece_count: PieceCount }),
  z.strictObject({ ply_gte: ply() }),
  z.strictObject({ random: z.object({ p: z.number().min(0).max(1) }) }), // engine uses the seeded RNG
]);

const Scope = z.enum(["both", "mover", "opponent", "trigger_piece"]);
const Select = z.enum(["all", "weakest", "strongest", "random"]);
const EffectSide = z.enum(["mover", "opponent", "white", "black"]);

export const Effect = z.union([
  z.strictObject({
    transform: z.object({
      from: PieceRef,
      to: PieceId,
      scope: Scope,
      select: Select.default("all"),
    }),
  }),
  z.strictObject({
    respawn: z.object({
      piece: z.union([PieceId, z.literal("trigger_piece")]),
      delayTurns: z.int().min(0).max(50),
      at: z.enum(["home", "spawn_tile"]).default("home"),
    }),
  }),
  z.strictObject({
    spawn: z.object({
      piece: PieceId,
      side: EffectSide,
      at: z.union([SquareList, z.literal("spawn_tile"), z.literal("random_empty")]),
      count: z.int().min(1).max(LIMITS.spawnCount).default(1),
    }),
  }),
  z.strictObject({
    remove: z.object({ scope: Scope, piece: PieceId.optional(), select: Select.optional() }),
  }),
  z.strictObject({ merge: z.object({ a: PieceId, b: PieceId, into: PieceId }) }),
  z.strictObject({ split: z.object({ piece: PieceId, into: z.tuple([PieceId, PieceId]) }) }),
  z.strictObject({
    tile: z.object({
      op: z.enum(["add", "remove", "move"]),
      kind: TileKind,
      at: z.union([SquareList, z.literal("random_empty")]),
      count: z.int().min(1).max(LIMITS.spawnCount).optional(),
    }),
  }),
  z.strictObject({
    grant_ability: z.object({
      ability: Id,
      side: EffectSide,
      uses: z.int().min(1).max(LIMITS.abilityUsesMax),
    }),
  }),
  z.strictObject({ swap_rule_phase: z.object({ phase: Id }) }),
  z.strictObject({ message: z.object({ text: text(LIMITS.messageChars) }) }),
]);

export const Trigger = z.object({
  id: Id,
  label: LABEL,
  on: Event,
  if: z.array(TriggerCondition).max(LIMITS.conditionsPerTrigger).default([]),
  do: z.array(Effect).min(1).max(LIMITS.effectsPerTrigger),
  limit: z
    .object({
      perGame: z.int().min(1).max(1000).optional(),
      perSide: z.int().min(1).max(1000).optional(),
    })
    .optional(),
});
