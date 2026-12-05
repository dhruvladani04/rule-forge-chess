import { TILE, type CompiledRules, type GameState } from "@rf/engine";

/** 07 §Findings format: replayable evidence lets a user step to the exact position. */
export interface Finding {
  level: "error" | "warn" | "info";
  code: string;
  message: string;
  evidence?: { moves: string[]; position: string };
  fix?: "ai" | `editor:${string}`;
}

/**
 * FEN-like position: ranks top to bottom; uppercase White, lowercase Black, "." empty, "#" wall,
 * "^" hazard, "o" portal, " " void; then side to move and ply.
 */
export function positionString(rules: CompiledRules, s: GameState): string {
  const rows: string[] = [];
  for (let y = rules.height - 1; y >= 0; y--) {
    let row = "";
    for (let x = 0; x < rules.width; x++) {
      const sq = y * rules.width + x;
      const id = s.board[sq] ?? -1;
      const p = id >= 0 ? s.pieces[id] : null;
      const bits = s.tiles[sq] ?? 0;
      if (p) row += p.side === 0 ? p.type : p.type.toLowerCase();
      else if (!rules.playable[sq]) row += " ";
      else if (bits & TILE.wall) row += "#";
      else if (bits & TILE.hazard) row += "^";
      else if (bits & TILE.portal) row += "o";
      else row += ".";
    }
    rows.push(row);
  }
  return `${rows.join("/")} ${s.sideToMove === 0 ? "w" : "b"} ${s.ply}`;
}
