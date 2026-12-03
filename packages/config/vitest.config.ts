import { defineConfig } from "vitest/config";

// Boundary tests lint real fixtures through the ESLint API, which takes a few seconds on a cold start.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 } });
