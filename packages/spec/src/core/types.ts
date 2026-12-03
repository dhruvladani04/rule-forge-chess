// Type-only re-exports: erased at runtime, so @rf/spec/core never loads Zod (decided M1).
// Deriving them from the schema means they cannot drift from it.
export type {
  RuleSpec,
  RuleSpecInput,
  PieceDefT as PieceDef,
  AtomT as Atom,
  ConditionT as Condition,
  RuleT as Rule,
  TriggerT as Trigger,
  EventT as TriggerEvent,
  EffectT as Effect,
  TriggerConditionT as TriggerCondition,
  AbilityT as Ability,
  WinConditionT as WinCondition,
  DrawRulesT as DrawRules,
  PhaseT as Phase,
  TileDefT as TileDef,
  SetupT as Setup,
} from "../schema/ruleSpec.js";
