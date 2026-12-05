// Bot-vs-bot tournament (16 M3): Medium vs Easy on classic, 100 games, colours alternating,
// fixed node budgets and seeds (reproducible). Score = wins + ½ draws; exits non-zero below 70%.
//   pnpm --filter @rf/bot build && pnpm --filter @rf/bot tournament [games] [presetId]
import { cpus } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { loadPreset } from "@rf/spec";
import { applyMove, compile, initialState, outcome } from "@rf/engine";
import { chooseMove } from "../dist/index.js";

function playGame(presetId, index) {
  const c = compile(loadPreset(presetId));
  if (!c.ok) throw new Error(presetId);
  const rules = c.value;
  const mediumSide = index % 2; // alternate colours
  let s = initialState(rules, [index + 1, 0x51ed, 0xbeef, 0x1234]);
  while (!s.result) {
    const level = s.sideToMove === mediumSide ? "medium" : "easy";
    const r = chooseMove(rules, s, { level, seed: index * 100003 + s.ply });
    if (!r.move) break;
    s = applyMove(rules, s, r.move, { trusted: true }).state;
  }
  const o = s.result ?? outcome(rules, s);
  return {
    index,
    mediumSide,
    winner: o ? o.winner : null,
    reason: o ? o.reason : "none",
    plies: s.ply,
  };
}

if (!isMainThread) {
  for (const i of workerData.indices) parentPort.postMessage(playGame(workerData.presetId, i));
} else {
  const games = Number(process.argv[2] ?? 100);
  const presetId = process.argv[3] ?? "classic";
  const threads = Math.max(1, Math.min(cpus().length - 1, games));
  const t0 = performance.now();
  const results = [];
  await Promise.all(
    Array.from({ length: threads }, (_, t) => {
      const indices = Array.from({ length: games }, (_, i) => i).filter((i) => i % threads === t);
      return new Promise((resolve, reject) => {
        const w = new Worker(new URL(import.meta.url), { workerData: { presetId, indices } });
        w.on("message", (r) => results.push(r));
        w.on("error", reject);
        w.on("exit", resolve);
      });
    }),
  );
  let wins = 0,
    draws = 0,
    losses = 0;
  const reasons = {};
  for (const r of results) {
    if (r.winner === null) draws++;
    else if (r.winner === r.mediumSide) wins++;
    else losses++;
    reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  }
  const score = (wins + draws / 2) / results.length;
  const avgPlies = results.reduce((a, r) => a + r.plies, 0) / results.length;
  console.log(
    `Medium vs Easy on ${presetId}: ${results.length} games on ${threads} threads in ${((performance.now() - t0) / 1000).toFixed(0)} s`,
  );
  console.log(
    `Medium W/D/L ${wins}/${draws}/${losses}  score ${(score * 100).toFixed(1)}%  avg ${avgPlies.toFixed(0)} plies  endings ${JSON.stringify(reasons)}`,
  );
  if (score < 0.7) {
    console.error("FAILED: Medium must score at least 70%");
    process.exit(1);
  }
  console.log("PASSED (≥ 70%)");
}
