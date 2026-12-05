import { defineConfig } from "vitest/config";

// Boundary tests lint real fixtures through the ESLint API: a few seconds cold, far longer when
// turbo runs the engine perft and property tests in parallel.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 120_000 } });
