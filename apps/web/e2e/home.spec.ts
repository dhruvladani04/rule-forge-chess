import { expect, test } from "@playwright/test";

test("M0: home page renders the placeholder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("RuleForge Chess");
});
