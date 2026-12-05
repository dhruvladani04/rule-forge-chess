import type { RngState, Seed } from "./types.js";

// xoshiro128** (Blackman & Vigna), 32-bit lanes. The only source of randomness in the engine (NFR-6).

const rotl = (x: number, k: number) => ((x << k) | (x >>> (32 - k))) >>> 0;

/** splitmix32, used only to expand a degenerate all-zero seed (xoshiro would emit zeros forever). */
function splitmix32(a: number): () => number {
  let s = a >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
}

export function seedRng(seed: Seed): RngState {
  const s: RngState = [seed[0] >>> 0, seed[1] >>> 0, seed[2] >>> 0, seed[3] >>> 0];
  if ((s[0] | s[1] | s[2] | s[3]) === 0) {
    const g = splitmix32(0);
    return [g(), g(), g(), g()];
  }
  return s;
}

/** Next 32-bit value. Mutates `s` in place: callers pass a state they own (a working copy). */
export function nextU32(s: RngState): number {
  const result = Math.imul(rotl(Math.imul(s[1], 5) >>> 0, 7), 9) >>> 0;
  const t = (s[1] << 9) >>> 0;
  s[2] = (s[2] ^ s[0]) >>> 0;
  s[3] = (s[3] ^ s[1]) >>> 0;
  s[1] = (s[1] ^ s[2]) >>> 0;
  s[0] = (s[0] ^ s[3]) >>> 0;
  s[2] = (s[2] ^ t) >>> 0;
  s[3] = rotl(s[3], 11);
  return result;
}

/** Uniform integer in [0, n) without modulo bias (rejection sampling; bounded in practice). */
export function nextInt(s: RngState, n: number): number {
  if (n <= 1) return 0;
  const limit = Math.floor(0x100000000 / n) * n;
  for (;;) {
    const v = nextU32(s);
    if (v < limit) return v % n;
  }
}

/** Float in [0, 1) with 32 bits of precision. */
export function nextFloat(s: RngState): number {
  return nextU32(s) / 0x100000000;
}
