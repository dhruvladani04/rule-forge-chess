import type { NextConfig } from "next";

const config: NextConfig = {
  // Lint runs once from the repo root (boundary rules need it); Next's per-app lint would miss them.
  eslint: { ignoreDuringBuilds: true },
  // Workspace packages ship compiled output, but transpile keeps source maps useful in dev.
  transpilePackages: ["@rf/ui"],
};

export default config;
