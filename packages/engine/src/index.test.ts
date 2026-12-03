import { describe, expect, it } from "vitest";
import { PACKAGE_NAME } from "./index.js";

describe("@rf/engine", () => {
  it("M0: exports its package name", () => {
    expect(PACKAGE_NAME).toBe("@rf/engine");
  });
});
