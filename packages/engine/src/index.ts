// @rf/engine public API (specs/05). Zero runtime dependencies beyond @rf/spec/core.
export { ENGINE_VERSION } from "./version.js";
export { compile } from "./compile.js";
export { initialState, stateToJSON, stateFromJSON, type GameStateJSON } from "./state.js";
export {
  legalMoves,
  legalMovesWithStates,
  activeTable,
  pseudoMoves,
  exposesRoyal,
} from "./legal.js";
export { applyMove, outcome, inCheck, IllegalMoveError } from "./api.js";
export { stateHash, positionKey } from "./hash.js";
export { moveKey, moveToString } from "./notation.js";
export { perft } from "./perft.js";
export { rulebook, features, describeAtom } from "./rulebook.js";
export { royalsCapturable } from "./attack.js";
export { squareIndex, squareName } from "./geometry.js";
export { computeBoardKey, combineKey } from "./zobrist.js";
export { TILE } from "./types.js";
export type {
  CompiledRules,
  EngineIssue,
  GameEvent,
  GameState,
  Move,
  Outcome,
  OutcomeReason,
  PieceInstance,
  Result,
  RulebookSection,
  RuleTable,
  Seed,
  Side,
} from "./types.js";
export const PACKAGE_NAME = "@rf/engine";
