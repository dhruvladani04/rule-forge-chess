import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { migrate } from "./migrate/index.js";
import { normalize } from "./normalize.js";

const dir = (name: string) => fileURLToPath(new URL(`../fixtures/${name}/`, import.meta.url));
const read = (folder: string, file: string): unknown =>
  JSON.parse(readFileSync(`${dir(folder)}${file}`, "utf8"));

interface InvalidFixture {
  description: string;
  expect: { code: string; path: string }[];
  spec: unknown;
}

describe("FR-SPEC-3/4/6: fixtures/invalid", () => {
  const files = readdirSync(dir("invalid")).filter((f) => f.endsWith(".json"));

  it("has at least one fixture per limit and per reference error", () => {
    expect(files.filter((f) => f.startsWith("limit-")).length).toBeGreaterThanOrEqual(20);
    expect(files.filter((f) => f.startsWith("ref-")).length).toBeGreaterThanOrEqual(10);
  });

  for (const file of files) {
    it(`FR-SPEC-3/4/6: ${file} is rejected with the expected codes`, () => {
      const fx = read("invalid", file) as InvalidFixture;
      expect(fx.expect.length, "fixture must declare expected errors").toBeGreaterThan(0);
      const result = migrate(fx.spec);
      expect(result.spec).toBeNull();
      const got = result.errors.map((e) => ({ code: e.code, path: e.path }));
      for (const want of fx.expect) expect(got).toContainEqual(want);
    });
  }
});

describe("FR-SPEC-1/2: fixtures/valid", () => {
  for (const file of readdirSync(dir("valid")).filter((f) => f.endsWith(".json"))) {
    it(`FR-SPEC-1: ${file} normalizes with no errors or warnings`, () => {
      const result = normalize(read("valid", file));
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
      expect(result.spec).not.toBeNull();
    });
  }
});
