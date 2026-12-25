// Runs the memory measurement (tests/performance/memory.test.ts) with --expose-gc.
import { execSync } from 'node:child_process';

execSync('npx vitest run --pool=forks', { stdio: 'inherit', env: { ...process.env, RT_PERF: '1' } });
