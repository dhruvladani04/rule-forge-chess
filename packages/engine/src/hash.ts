import { canonicalJSON, sha256 } from "@rf/spec/core";
import { stateToJSON } from "./state.js";
import type { CompiledRules, GameState } from "./types.js";
import { combineKey } from "./zobrist.js";

/** Zobrist position key for repetition and the bot's transposition table (05 §Hashes). */
export function positionKey(rules: CompiledRules, s: GameState): bigint {
  const [hi, lo] = combineKey(rules, s);
  return (BigInt(hi) << 32n) | BigInt(lo);
}

/** Full-state digest: first 16 hex chars of sha256 over everything (multiplayer parity, 05). */
export function stateHash(s: GameState): string {
  return sha256(canonicalJSON(stateToJSON(s))).slice(0, 16);
}
