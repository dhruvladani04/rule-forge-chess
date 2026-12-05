import { defineConfig } from "vitest/config";

// Fast suite for `pnpm test`; the 10k property run and preset deep checks live in vitest.deep.config.ts.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/**/*.deep.test.ts"],
    testTimeout: 180_000,
  },
});
