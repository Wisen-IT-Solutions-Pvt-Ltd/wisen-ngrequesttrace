import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Memory measurements run only from `npm run benchmark` (RT_PERF=1).
const perf = process.env['RT_PERF'] === '1';

export default defineConfig({
  cacheDir: '.vite-cache',
  resolve: {
    alias: {
      'wisen-ngrequesttrace': fileURLToPath(new URL('./projects/wisen-ngrequesttrace/src/public-api.ts', import.meta.url)),
    },
  },
  esbuild: { target: 'es2022' },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: perf ? ['tests/performance/**/*.test.ts'] : ['tests/**/*.test.ts'],
    exclude: perf ? [] : ['tests/performance/**', 'node_modules/**'],
    poolOptions: { forks: { execArgv: perf ? ['--expose-gc'] : [] } },
    benchmark: { include: ['tests/performance/**/*.bench.ts'] },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      include: ['projects/wisen-ngrequesttrace/src/lib/**/*.ts'],
      exclude: ['**/models.ts'],
      thresholds: { lines: 95, statements: 95, functions: 95, branches: 90 },
    },
  },
});
