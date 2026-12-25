# Contributing

Thank you for helping improve wisen-ngrequesttrace.

## Setup

```bash
npm install
npm run playground          # demo app at http://localhost:4200
```

## Commands

| Command | What it does |
|---|---|
| `npm run build` | Builds the library with ng-packagr (Angular Package Format, partial compilation) into `dist/wisen-ngrequesttrace`. |
| `npm run test` | All tests (Vitest, jsdom; SSR and package tests run in Node). |
| `npm run test:coverage` | Tests with coverage thresholds (95 % lines, 90 % branches). |
| `npm run test:integration` | Integration tests against the real `HttpClient` chain. |
| `npm run test:ssr` | Server-side rendering tests. |
| `npm run test:compatibility` | Installs the packed tarball into clean Angular 20, 21 and 22 projects, runs the tests against it, type-checks and builds a consumer app. Writes `reports/compatibility.json`. |
| `npm run lint` | ESLint (type-checked rules). |
| `npm run typecheck` | `tsc --noEmit` for the workspace and the library. |
| `npm run benchmark` | CPU benchmarks and memory measurement; writes `reports/benchmark.json` and `reports/memory.json`. |
| `npm run size` | Incremental bundle size via Angular CLI production builds; writes `reports/size.json`. Needs `npm run build`. |
| `npm run playground` / `playground:build` | Serve or build the demo app. |
| `npm run pack:check` | `npm pack --dry-run` of the built package. |
| `npm run pack` | Packs into `release/` (never publishes). |
| `npm run validate` | typecheck, lint, coverage, build, size, pack check. |

## Guidelines

- Observe, never change: no request, response or timing changes, no extra subscriptions.
- Public Angular APIs only (no `ɵ` imports); `tests/compatibility/package.test.ts` checks this.
- No timers, DOM access, storage or network code in the library.
- Every diagnostic needs a test, a stable code and honest confidence.
- Keep memory bounded and the bundle small; run `npm run size` before and after.
- Update the README, `docs/` and `CHANGELOG.md` with behaviour changes.
