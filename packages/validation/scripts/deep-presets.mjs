// Deep check (L3) of every preset; prints time per preset, exits non-zero if any takes ≥ 60 s
// or finds a violation (16 M3).   pnpm --filter @rf/validation build && pnpm --filter @rf/validation deep-presets
import { PRESETS, loadPreset } from "@rf/spec";
import { compile } from "@rf/engine";
import { computeBadge, deepCheck, quickCheck } from "../dist/index.js";

let failed = false;
for (const p of PRESETS) {
  const c = compile(loadPreset(p.id));
  if (!c.ok) throw new Error(p.id);
  const t0 = performance.now();
  const l3 = deepCheck(c.value, { now: () => performance.now() });
  const secs = (performance.now() - t0) / 1000;
  const l2 = quickCheck(c.value);
  const m = l3.metrics;
  const { badge, reasons } = computeBadge({
    l1Passed: true,
    l2,
    l3,
    drawishByDesign: loadPreset(p.id).meta.drawishByDesign,
  });
  const ok = l3.passed && secs < 60;
  if (!ok) failed = true;
  console.log(
    `${p.id.padEnd(18)} ${secs.toFixed(1).padStart(5)} s  positions ${String(l3.positions).padStart(6)}  games ${m.games}  W/B ${m.wins.join("/")}  decisive(reach) ${(l3.reachDecisiveRate * 100).toFixed(0)}%  violations ${l3.findings.length}  ${badge}${reasons.length ? ` (${reasons.join("; ")})` : ""}`,
  );
  for (const f of l3.findings.slice(0, 2))
    console.log(`   ${f.code}: ${f.message} @ ${f.evidence?.position}`);
}
if (failed) {
  console.error("FAILED: a preset took ≥ 60 s or found violations");
  process.exit(1);
}
console.log("All presets deep-checked in < 60 s each with zero violations.");
