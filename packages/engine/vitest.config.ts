import { defineConfig } from "vitest/config";

// Engine tests live outside src so they may use the full @rf/spec (presets, normalize, arbitrary).
export default defineConfig({ test: { include: ["test/**/*.test.ts"], testTimeout: 60_000 } });
