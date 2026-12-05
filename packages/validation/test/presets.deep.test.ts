import { PRESETS, loadPreset } from "@rf/spec";
import { describe, expect, it } from "vitest";
import { computeBadge, deepCheck, quickCheck } from "../src/index.js";
import { presetRules } from "./helpers.js";

// 16 M3: deep check of every preset in < 60 s, zero violations; every preset should be Certified.
describe("FR-VAL-6/9: deep check of every preset", () => {
  for (const p of PRESETS) {
    it(`FR-VAL-6/9: deepCheck(${p.id}) < 60 s, zero violations, Certified`, () => {
      const rules = presetRules(p.id);
      const t0 = performance.now();
      const l3 = deepCheck(rules);
      const secs = (performance.now() - t0) / 1000;
      expect(l3.findings).toEqual([]);
      expect(secs).toBeLessThan(60);
      const { badge, reasons } = computeBadge({
        l1Passed: true,
        l2: quickCheck(rules),
        l3,
        drawishByDesign: loadPreset(p.id).meta.drawishByDesign,
      });
      expect(badge, reasons.join("; ")).toBe("Certified");
    });
  }
});
