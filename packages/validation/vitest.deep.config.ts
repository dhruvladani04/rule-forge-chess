import { defineConfig } from "vitest/config";

// CI "deep" job (decided M3): 10k-case property test + deep check of every preset.
export default defineConfig({
  test: { include: ["test/**/*.deep.test.ts"], testTimeout: 3_600_000 },
});
