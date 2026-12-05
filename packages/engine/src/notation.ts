import { squareName } from "./geometry.js";
import type { CompiledRules, Move } from "./types.js";

/** Stable identity of a move (dedupe and legality checks). */
export function moveKey(m: Move): string {
  if (m.kind === "pass") return "pass";
  if (m.kind === "ability") return `@${m.ability}:${m.from ?? ""}-${m.to ?? ""}`;
  return `${m.from}-${m.to}${m.promotion ? `=${m.promotion}` : ""}${m.castle ? "c" : ""}`;
}

/** Human/replay notation: e2e4, e7e8=Q, @teleport b2>d4, @double_move, pass. */
export function moveToString(rules: CompiledRules, m: Move): string {
  const sq = (i: number) => squareName(i, rules.width);
  if (m.kind === "pass") return "pass";
  if (m.kind === "ability") {
    const parts = [
      m.from !== undefined ? sq(m.from) : "",
      m.to !== undefined ? sq(m.to) : "",
    ].filter(Boolean);
    return `@${m.ability}${parts.length ? ` ${parts.join(">")}` : ""}`;
  }
  return `${sq(m.from)}${sq(m.to)}${m.promotion ? `=${m.promotion}` : ""}`;
}
