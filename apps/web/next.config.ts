import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Produces a small self-contained server in .next/standalone for the Docker image.
  output: 'standalone',
  // In a pnpm monorepo, dependencies live in the root node_modules, so trace files from the repo root.
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  poweredByHeader: false,
  // Dev only: the Next.js badge sits bottom-left by default and covers the "Log out" button.
  devIndicators: { position: 'bottom-right' },
  // Don't let `next dev` write an AGENTS.md file into the repo.
  agentRules: false,
};

export default nextConfig;
