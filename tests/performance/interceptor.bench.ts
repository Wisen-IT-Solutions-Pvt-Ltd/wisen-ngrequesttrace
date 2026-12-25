import { bench, describe } from 'vitest';
import { harness, pendingBackend, requests, syncBackend } from './harness';

const pool = requests(1000);
const same = requests(1)[0]!;

const traced = harness({ detectDuplicates: true });
const disabled = harness({ enabled: false });
const dupHeavy = harness({ diagnosticCooldownMs: 5000 });
const large = harness({ historyLimit: 10_000, diagnosticLimit: 5_000 });
const concurrent = harness({ maxConcurrencyThreshold: 1000 });

// Fill the large history once, so its benches measure a full ring buffer.
for (let i = 0; i < 10_000; i++) large.run(pool[i % 1000]!).subscribe();

function runMany(h: ReturnType<typeof harness>, n: number) {
  for (let i = 0; i < n; i++) h.run(pool[i % 1000]!).subscribe();
}

describe('per execution (synchronous controlled backend)', () => {
  let i = 0;
  bench('baseline: backend only, no interceptor', () => {
    syncBackend(pool[i++ % 1000]!).subscribe();
  });
  bench('traced execution', () => {
    traced.run(pool[i++ % 1000]!).subscribe();
  });
  bench('tracing disabled', () => {
    disabled.run(pool[i++ % 1000]!).subscribe();
  });
  bench('duplicate-heavy (same request every time)', () => {
    dupHeavy.run(same).subscribe();
  });
  bench('large retained history (10,000 traces): insertion', () => {
    large.run(pool[i++ % 1000]!).subscribe();
  });
});

describe('batches', () => {
  for (const n of [100, 1000, 10_000]) {
    const h = harness({ historyLimit: 100 });
    bench(`${n.toLocaleString('en')} observed executions`, () => runMany(h, n), { iterations: n >= 10_000 ? 5 : 20 });
  }
  bench('100 concurrent executions (start all, then complete all)', () => {
    const b = pendingBackend();
    const subs = pool.slice(0, 100).map((r) => concurrent.run(r, b.next).subscribe());
    b.release();
    for (const s of subs) s.unsubscribe();
  });
});

describe('reads (lazy signals and on-demand analysis)', () => {
  bench('history() after a change (10,000 retained)', () => {
    large.run(same).subscribe();
    large.service.history();
  });
  bench('statistics() after a change (10,000 retained, percentiles)', () => {
    large.run(same).subscribe();
    large.service.statistics();
  });
  bench('history() unchanged (cached computed)', () => {
    large.service.history();
  });
});
