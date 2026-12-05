import { z } from "zod";
import { LIMITS } from "../core/limits.js";
import { Board, Setup, TurnRules } from "./board.js";
import { Id, LABEL, PieceId, Tag, maxKeys, text } from "./common.js";
import { PieceDef, Pieces } from "./pieces.js";
import { DrawRules, Rule, WinCondition } from "./rules.js";
import { Trigger } from "./triggers.js";

const AbilityParams = z.strictObject({
  turns: z.int().min(1).max(LIMITS.abilityParamTurnsMax).optional(),
  piece: PieceId.optional(),
});

// Ability kinds and their contracts: specs/05 §Ability contracts.
export const Ability = z
  .object({
    id: Id,
    label: LABEL,
    kind: z.enum(["teleport", "undo", "swap", "freeze", "shield", "double_move", "summon"]),
    pieces: z.union([z.array(PieceId).min(1).max(LIMITS.pieceTypes), z.literal("*")]).default("*"),
    target: z.enum(["empty", "own_half", "enemy_piece", "own_piece"]).default("empty"),
    uses: z.int().min(1).max(LIMITS.abilityUsesMax).default(1),
    cooldownTurns: z.int().min(0).max(LIMITS.cooldownTurnsMax).default(0),
    consumesTurn: z.boolean().default(true),
    params: AbilityParams.optional(),
  })
  .superRefine((a, ctx) => {
    const p = a.params ?? {};
    const bad = (message: string) =>
      ctx.addIssue({
        code: "custom",
        message,
        path: ["params"],
        params: { code: "INVALID_VALUE" },
      });
    if (a.kind === "summon" && !p.piece) bad("A summon ability needs params.piece.");
    if (a.kind !== "summon" && p.piece) bad(`params.piece only applies to summon, not ${a.kind}.`);
    if (p.turns !== undefined && a.kind !== "freeze" && a.kind !== "shield") {
      bad(`params.turns only applies to freeze and shield, not ${a.kind}.`);
    }
  });

// A rule phase is a patch over the base spec (04 §Triggers, Rule phases).
export const Phase = z.object({
  id: Id,
  pieces: z.record(PieceId, PieceDef).superRefine(maxKeys(LIMITS.phasePieces)).optional(),
  rules: z.array(Rule).max(LIMITS.rules).optional(),
  win: z.array(WinCondition).max(LIMITS.winConditions).optional(),
});

export const Meta = z.object({
  name: text(LIMITS.nameChars).default("Untitled variant"),
  description: text(LIMITS.descriptionChars).default(""),
  tags: z.array(Tag).max(LIMITS.tags).default([]),
  theme: z.enum(["classic", "fantasy", "competitive", "experimental", "auto"]).default("auto"),
  language: z.literal("en").default("en"),
  // No default on purpose: an absent flag must not change existing spec hashes (07, M3).
  drawishByDesign: z.boolean().optional(),
});

export const RuleSpecSchema = z.object({
  specVersion: z.literal(1).default(1),
  meta: Meta.prefault({}),
  board: Board.prefault({}),
  pieces: Pieces.default({}),
  setup: Setup.prefault({}),
  turn: TurnRules.prefault({}),
  rules: z.array(Rule).max(LIMITS.rules).default([]),
  triggers: z.array(Trigger).max(LIMITS.triggers).default([]),
  abilities: z.array(Ability).max(LIMITS.abilities).default([]),
  // Omitted or empty → checkmate with check enforced; resolved by effectiveRules (core), not here.
  win: z.array(WinCondition).max(LIMITS.winConditions).optional(),
  draw: DrawRules.prefault({}),
  phases: z.array(Phase).max(LIMITS.phases).default([]),
  players: z.literal(2).default(2),
});

/** A normalized spec: every default filled. This is what the engine consumes. */
export type RuleSpec = z.output<typeof RuleSpecSchema>;
/** What a person or model may write: defaults optional. */
export type RuleSpecInput = z.input<typeof RuleSpecSchema>;
export type PieceDefT = RuleSpec["pieces"][string];
export type AtomT = PieceDefT["moves"][number];
export type ConditionT = AtomT["conditions"][number];
export type RuleT = RuleSpec["rules"][number];
export type TriggerT = RuleSpec["triggers"][number];
export type EventT = TriggerT["on"];
export type EffectT = TriggerT["do"][number];
export type TriggerConditionT = TriggerT["if"][number];
export type AbilityT = RuleSpec["abilities"][number];
export type WinConditionT = NonNullable<RuleSpec["win"]>[number];
export type DrawRulesT = RuleSpec["draw"];
export type PhaseT = RuleSpec["phases"][number];
export type TileDefT = RuleSpec["board"]["tiles"][number];
export type SetupT = RuleSpec["setup"];
