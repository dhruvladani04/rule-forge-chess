// Re-records the golden corpus (ADR-007). Run only when ENGINE_VERSION was bumped on purpose:
//   pnpm --filter @rf/engine build && pnpm --filter @rf/engine goldens
// Writes test/golden/replays/<preset>.json (moves + per-ply stateHash) and test/golden/perft.json.
import { mkdirSync, writeFileSync } from "node:fs";
import { PRESETS, loadPreset } from "@rf/spec";
import {
  ENGINE_VERSION,
  applyMove,
  compile,
  initialState,
  legalMoves,
  moveToString,
  perft,
  stateHash,
} from "../dist/index.js";

const SEED = [0x12345678, 0x9abcdef0, 0x0fedcba9, 0x87654321];
const PLIES = 80;
const dir = new URL("../test/golden/", import.meta.url);
mkdirSync(new URL("replays/", dir), { recursive: true });

// mulberry32: picks moves; independent of the engine's own RNG.
const rand = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const perftGoldens = {};
PRESETS.forEach((p, i) => {
  const c = compile(loadPreset(p.id));
  if (!c.ok) throw new Error(`${p.id}: ${JSON.stringify(c.errors)}`);
  const rules = c.value;
  let s = initialState(rules, SEED);
  const rnd = rand(1000 + i);
  const moves = [];
  const hashes = [stateHash(s)];
  for (let ply = 0; ply < PLIES && !s.result; ply++) {
    const legal = legalMoves(rules, s);
    if (!legal.length) break;
    const m = legal[Math.floor(rnd() * legal.length)];
    moves.push(moveToString(rules, m));
    s = applyMove(rules, s, m).state;
    hashes.push(stateHash(s));
  }
  const replay = {
    engineVersion: ENGINE_VERSION,
    preset: p.id,
    seed: SEED,
    moves,
    hashes,
    result: s.result,
  };
  writeFileSync(new URL(`replays/${p.id}.json`, dir), JSON.stringify(replay, null, 2) + "\n");
  const s0 = initialState(rules, SEED);
  perftGoldens[p.id] = [1, 2, 3].map((d) => perft(rules, s0, d));
  console.log(`${p.id}: ${moves.length} plies, perft ${perftGoldens[p.id].join("/")}`);
});
writeFileSync(
  new URL("perft.json", dir),
  JSON.stringify({ engineVersion: ENGINE_VERSION, perft: perftGoldens }, null, 2) + "\n",
);
