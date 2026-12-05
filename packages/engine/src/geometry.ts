import type { Side } from "./types.js";

// Square index = (rank - 1) * width + file. White (side 0) starts on rank 1.

export function squareIndex(name: string, width: number): number {
  const file = name.charCodeAt(0) - 97;
  const rank = Number(name.slice(1));
  return (rank - 1) * width + file;
}

export function squareName(idx: number, width: number): string {
  return `${String.fromCharCode(97 + (idx % width))}${Math.floor(idx / width) + 1}`;
}

/** Owner-relative rank, 1-based (Q17): rank 1 is the owner's back rank. */
export function relativeRank(idx: number, width: number, height: number, side: Side): number {
  const rank = Math.floor(idx / width) + 1;
  return side === 0 ? rank : height + 1 - rank;
}

/** Mirror rules from the prototype's expandDirs: the base vector plus its reflections. */
export function expandVector(a: number, b: number, symmetry: string): [number, number][] {
  const seen = new Map<string, [number, number]>();
  const add = (x: number, y: number) => {
    const key = `${x},${y}`;
    if (!seen.has(key)) seen.set(key, [x || 0, y || 0]);
  };
  const sx = symmetry === "x" || symmetry === "xy" || symmetry === "all";
  const sy = symmetry === "y" || symmetry === "xy" || symmetry === "all";
  const bases: [number, number][] = [[a, b]];
  if (symmetry === "all") bases.push([b, a]);
  for (const [p, q] of bases) {
    add(p, q);
    if (sx) add(-p, q);
    if (sy) add(p, -q);
    if (sx && sy) add(-p, -q);
  }
  return [...seen.values()];
}

export const gcd = (a: number, b: number): number => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
};

/** The 8 neighbours in a fixed scan order (rank ascending, then file ascending) from the owner's view. */
export function neighbours(idx: number, width: number, height: number, side: Side): number[] {
  const x = idx % width;
  const y = Math.floor(idx / width);
  const out: number[] = [];
  const dys = side === 0 ? [-1, 0, 1] : [1, 0, -1];
  for (const dy of dys) {
    for (const dx of [-1, 0, 1]) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height) out.push(ny * width + nx);
    }
  }
  return out;
}
