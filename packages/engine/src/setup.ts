import type { RuleSpec } from "@rf/spec/core";
import { nextInt } from "./rng.js";
import type { RngState, Side } from "./types.js";

export interface Placed {
  at: string;
  piece: string;
  side: Side;
}

const sq = (file: number, rank: number) => `${String.fromCharCode(97 + file)}${rank}`;
const fileOf = (name: string) => name.charCodeAt(0) - 97;
const rankOf = (name: string) => Number(name.slice(1));

/** Expand placement (rows or list) and apply setup.mirror (Q22). No randomness here. */
export function placementOf(spec: RuleSpec): { pieces: Placed[]; mirrorConflict: boolean } {
  const { width, height } = spec.board;
  const placement = spec.setup.placement;
  const pieces: Placed[] = [];
  if (Array.isArray(placement)) {
    placement.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch === ".") return;
        const upper = ch.toUpperCase();
        pieces.push({ at: sq(x, height - y), piece: upper, side: ch === upper ? 0 : 1 });
      }),
    );
  } else {
    for (const p of placement.pieces)
      pieces.push({ at: p.at, piece: p.piece, side: p.side === "white" ? 0 : 1 });
  }
  const mirror = spec.setup.mirror;
  if (!mirror || mirror === "none") return { pieces, mirrorConflict: false };
  if (pieces.some((p) => p.side === 1)) return { pieces, mirrorConflict: true };
  const black = pieces.map((p) => {
    const file = mirror === "rotate" ? width - 1 - fileOf(p.at) : fileOf(p.at);
    return { at: sq(file, height + 1 - rankOf(p.at)), piece: p.piece, side: 1 as Side };
  });
  return { pieces: [...pieces, ...black], mirrorConflict: false };
}

/**
 * chess960_like (Q22): shuffle White's rank-1 pieces with the game RNG and copy the arrangement onto
 * Black's back rank by file. With castling, each royal must sit between two of its partners.
 */
export function shuffleBackRank(
  spec: RuleSpec,
  pieces: Placed[],
  rng: RngState,
  castling: { royal: string; partner: string }[],
): Placed[] {
  const height = spec.board.height;
  const back = pieces
    .filter((p) => p.side === 0 && rankOf(p.at) === 1)
    .sort((a, b) => fileOf(a.at) - fileOf(b.at));
  if (back.length < 2) return pieces;
  const files = back.map((p) => fileOf(p.at));
  const ok = (types: string[]) =>
    castling.every((c) =>
      types.every((t, i) => {
        if (t !== c.royal) return true;
        return types.slice(0, i).includes(c.partner) && types.slice(i + 1).includes(c.partner);
      }),
    );
  let chosen = back.map((p) => p.piece);
  for (let attempt = 0; attempt < 200; attempt++) {
    const types = back.map((p) => p.piece);
    for (let i = types.length - 1; i > 0; i--) {
      const j = nextInt(rng, i + 1);
      [types[i], types[j]] = [types[j] as string, types[i] as string];
    }
    if (ok(types)) {
      chosen = types;
      break;
    }
  }
  const byFile = new Map(files.map((f, i) => [f, chosen[i] as string]));
  return pieces.map((p) => {
    const r = rankOf(p.at);
    const f = fileOf(p.at);
    if ((p.side === 0 && r === 1) || (p.side === 1 && r === height)) {
      const t = byFile.get(f);
      if (t !== undefined) return { ...p, piece: t };
    }
    return p;
  });
}
