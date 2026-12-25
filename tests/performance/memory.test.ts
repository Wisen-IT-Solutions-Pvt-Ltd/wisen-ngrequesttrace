// Run by `npm run benchmark` (RT_PERF=1, node --expose-gc): heap growth for long
// sessions, showing that retained memory is bounded by historyLimit.
import { writeFileSync, mkdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { harness, requests } from './harness';

const gc = (globalThis as { gc?: () => void }).gc;
const heap = () => {
  gc?.();
  gc?.();
  return process.memoryUsage().heapUsed;
};

it('retained memory is bounded by historyLimit', () => {
  expect(gc).toBeTypeOf('function');
  const pool = requests(1000);
  const results: Record<string, unknown>[] = [];
  for (const historyLimit of [100, 1000, 10_000]) {
    const before = heap();
    const h = harness({ historyLimit, diagnosticLimit: 200 });
    const rows: Record<string, number> = {};
    for (const n of [1_000, 10_000, 50_000]) {
      const done = n === 1_000 ? 0 : n === 10_000 ? 1_000 : 10_000;
      for (let i = done; i < n; i++) h.run(pool[i % 1000]!).subscribe();
      rows[`heapGrowthAfter${n}`] = heap() - before;
    }
    expect(h.service.history().length).toBe(historyLimit);
    results.push({ historyLimit, executions: 50_000, ...rows, retained: h.service.history().length });
    h.injector.destroy();
  }
  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/memory.json', JSON.stringify({ measuredAt: new Date().toISOString(), node: process.version, note: 'heapUsed growth after forced GC, measured from before the engine was created; executions use 1,000 distinct URLs', results }, null, 2) + '\n');
  console.table(results);
}, 120_000);
