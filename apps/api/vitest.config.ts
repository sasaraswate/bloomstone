import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC is used so NestJS decorator metadata (dependency injection) works under Vitest.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/db/global-setup.ts'],
    // DB test files share one database; run files sequentially to keep fixtures simple.
    fileParallelism: false,
  },
});
