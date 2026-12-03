import { describe, expect, it } from "vitest";
import { PACKAGE_NAME } from "./index.js";

describe("@rf/ui", () => {
  it("M0: exports its package name", () => {
    expect(PACKAGE_NAME).toBe("@rf/ui");
  });
});

describe("strings", () => {
  it("M0: t() returns English text for every key", async () => {
    const { t } = await import("./strings/index.js");
    const { en } = await import("./strings/en.js");
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(t(key)).toBe(en[key]);
      expect(t(key).length).toBeGreaterThan(0);
    }
  });

  it("M0: unknown locale falls back to English", async () => {
    const { t } = await import("./strings/index.js");
    expect(t("app.name", "xx")).toBe("RuleForge Chess");
  });
});
