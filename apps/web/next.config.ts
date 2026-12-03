import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Produces a small self-contained server in .next/standalone for the Docker image.
  output: 'standalone',
  // In a pnpm monorepo, dependencies live in the root node_modules, so trace files from the repo root.
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  poweredByHeader: false,
};

export default nextConfig;
