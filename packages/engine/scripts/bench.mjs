// NFR-1 benchmark + worst-case timing for the Workers Free CPU limit (05, 16 M2).
//   pnpm --filter @rf/engine build && pnpm --filter @rf/engine bench
// Exits non-zero if legalMoves p95 on 8×8 presets is ≥ 5 ms.
import { readFileSync } from "node:fs";
import { PRESETS, loadPreset, normalize } from "@rf/spec";
import { applyMove, compile, initialState, legalMoves } from "../dist/index.js";

const SEED = [0x12345678, 0x9abcdef0, 0x0fedcba9, 0x87654321];
const rand = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};
const fmt = (ms) => `${ms.toFixed(3)} ms`;

/** Seeded random games; returns states along the way. */
function positions(rules, games, plies, salt) {
  const out = [];
  for (let g = 0; g < games; g++) {
    let s = initialState(rules, [SEED[0] + g, SEED[1], SEED[2], SEED[3]]);
    const rnd = rand(salt * 1000 + g);
    for (let i = 0; i < plies && !s.result; i++) {
      out.push(s);
      const moves = legalMoves(rules, s);
      if (!moves.length) break;
      s = applyMove(rules, s, moves[Math.floor(rnd() * moves.length)], { trusted: true }).state;
    }
  }
  return out;
}

const compiled = (spec) => {
  const c = compile(spec);
  if (!c.ok) throw new Error(JSON.stringify(c.errors));
  return c.value;
};

// ---- NFR-1: legalMoves on every 8×8 preset ----
const eight = PRESETS.filter((p) => {
  const s = loadPreset(p.id);
  return s.board.width === 8 && s.board.height === 8;
});
const times = [];
eight.forEach((p, i) => {
  const rules = compiled(loadPreset(p.id));
  const states = positions(rules, 4, 70, i + 1);
  for (const s of states.slice(0, 20)) legalMoves(rules, s); // warm-up
  for (const s of states) {
    const t0 = performance.now();
    legalMoves(rules, s);
    times.push(performance.now() - t0);
  }
});
const p50 = pct(times, 50);
const p95 = pct(times, 95);
console.log(
  `NFR-1 legalMoves on ${eight.length} 8x8 presets, ${times.length} positions: p50 ${fmt(p50)}, p95 ${fmt(p95)}, max ${fmt(Math.max(...times))}`,
);

// ---- Worst case legalMoves + applyMove for trigger-heavy rulesets (Workers Free: 10 ms CPU) ----
const allMechanics = normalize(
  JSON.parse(
    readFileSync(new URL("../../spec/fixtures/valid/all-mechanics.json", import.meta.url), "utf8"),
  ),
).spec;
const heavy = [
  ["merge_masters", loadPreset("merge_masters")],
  ["rule_roulette", loadPreset("rule_roulette")],
  ["shapeshifters", loadPreset("shapeshifters")],
  ["all-mechanics fixture", allMechanics],
];
const report = [];
heavy.forEach(([name, spec], i) => {
  const rules = compiled(spec);
  const states = positions(rules, 4, 80, 50 + i);
  const rnd = rand(77 + i);
  const per = [];
  for (const s of states.slice(0, 20)) legalMoves(rules, s);
  for (const s of states) {
    const t0 = performance.now();
    const moves = legalMoves(rules, s);
    if (moves.length) applyMove(rules, s, moves[Math.floor(rnd() * moves.length)]);
    per.push(performance.now() - t0);
  }
  report.push({ name, positions: per.length, p95: pct(per, 95), max: Math.max(...per) });
});
console.log("Worst-case legalMoves + validated applyMove (one server-side move):");
for (const r of report)
  console.log(
    `  ${r.name.padEnd(22)} positions ${String(r.positions).padStart(4)}  p95 ${fmt(r.p95)}  max ${fmt(r.max)}`,
  );
console.log("Workers Free CPU limit per invocation: 10 ms (docs/free-tier-limits.md).");

if (p95 >= 5) {
  console.error(`NFR-1 FAILED: p95 ${fmt(p95)} ≥ 5 ms`);
  process.exit(1);
}
console.log("NFR-1 passed (p95 < 5 ms).");
