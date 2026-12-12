import path from "node:path";
import type { NextConfig } from "next";

const repoRoot = path.join(import.meta.dirname, "..");

const nextConfig: NextConfig = {
  // One `next start` process serves the app and follows the chain (instrumentation.ts).
  // Never `output: "standalone"`: the judges run `next start` from this folder.
  // Server-only packages load with Node's own require: PGlite's WASM and data files stay in
  // node_modules, and the off-chain package (a symlink to ../off-chain) keeps its own dependencies.
  serverExternalPackages: ["@electric-sql/pglite", "postgres", "pdfkit", "yakusoku-off-chain"],
  turbopack: {
    root: repoRoot,
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
  outputFileTracingRoot: repoRoot,
  poweredByHeader: false,
  devIndicators: false,
  // `next dev` would write agent instructions into this folder; the entry carries none (rules §5).
  agentRules: false,
  experimental: { agentUpgrade: false, serverActions: { bodySizeLimit: "6mb" } },
};

export default nextConfig;
