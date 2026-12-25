// Vitest writes absolute file paths into the benchmark report; keep them repo-relative.
import { readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';

const file = 'reports/benchmark.json';
const data = JSON.parse(readFileSync(file, 'utf8'));
const fix = (v) =>
  Array.isArray(v) ? v.map(fix) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'filepath' && typeof x === 'string' ? relative(process.cwd(), x).replace(/\\/g, '/') : fix(x)]))
    : v;
writeFileSync(file, JSON.stringify(fix(data), null, 2) + '\n');
