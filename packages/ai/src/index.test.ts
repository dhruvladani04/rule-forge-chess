import { describe, expect, it } from "vitest";
import { PACKAGE_NAME } from "./index.js";

describe("@rf/ai", () => {
  it("M0: exports its package name", () => {
    expect(PACKAGE_NAME).toBe("@rf/ai");
  });
});
