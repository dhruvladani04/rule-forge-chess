import { BUDGETS, type LevelReport } from "./levels.js";

export type Badge = "None" | "Unchecked" | "Quick-checked" | "Certified" | "Certified + Balanced";

/** Badge per 07 §Certification levels (FR-VAL-9). */
export function computeBadge(input: {
  l1Passed: boolean;
  l2?: LevelReport | undefined;
  l3?: LevelReport | undefined;
  balanced?: (LevelReport & { whiteScore: number }) | undefined;
  drawishByDesign?: boolean | undefined;
}): { badge: Badge; reasons: string[] } {
  const reasons: string[] = [];
  if (!input.l1Passed) return { badge: "None", reasons: ["L1 failed"] };
  let badge: Badge = "Unchecked";
  if (!input.l2) return { badge, reasons: ["L2 not run"] };
  if (!input.l2.passed) return { badge, reasons: ["L2 found invariant violations"] };
  badge = "Quick-checked";
  const l3 = input.l3;
  if (!l3) return { badge, reasons: ["L3 not run"] };
  const d = BUDGETS.deep;
  const random = l3.games.filter((g) => g.kind === "random").length;
  const bot = l3.games.filter((g) => g.kind === "bot").length;
  if (!l3.passed) reasons.push("L3 found invariant violations or was aborted");
  if (random < d.randomGames) reasons.push(`only ${random} random games (need ${d.randomGames})`);
  if (bot < d.botGames) reasons.push(`only ${bot} bot games (need ${d.botGames})`);
  if (l3.positions < d.minPositions) reasons.push("fewer than 10,000 positions checked");
  const reach = l3.games.filter((g) => g.kind === "reach").length;
  if (reach < d.reachGames) reasons.push(`only ${reach} reachability games (need ${d.reachGames})`);
  // Decisive rate from Medium-vs-Easy games (M3 decision): random or weak play rarely mates.
  if (l3.reachDecisiveRate < 0.2 && !input.drawishByDesign) {
    reasons.push(
      `decisive rate ${(l3.reachDecisiveRate * 100).toFixed(0)}% < 20% and not marked drawish by design`,
    );
  }
  if (reasons.length) return { badge, reasons };
  badge = "Certified";
  if (input.balanced?.passed) badge = "Certified + Balanced";
  else
    reasons.push(
      input.balanced
        ? `White scores ${(input.balanced.whiteScore * 100).toFixed(0)}%, outside 40-60%`
        : "Balanced check pending",
    );
  return { badge, reasons };
}
