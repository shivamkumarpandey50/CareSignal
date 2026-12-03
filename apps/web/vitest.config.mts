import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Unit tests for the web app's logic: auth routes, the API proxy, the SSE reader, helpers.
// They run in Node (no browser needed); fetch is replaced with a fake in each test.
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
