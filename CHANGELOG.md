# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-25

First release. *Every HTTP request has a story. Know where it started.*

### Added

- `requestTraceInterceptor` (functional) and `withRequestTrace()`: execution-level tracing of every `HttpClient` subscription, with lifecycle status (`pending`, `success`, `error`, `cancelled`, `incomplete`), monotonic timing, response status, sanitized response URL, redirect flag, upload and download progress, event count and a `sentEventObserved` hint.
- Explicit attribution through `HttpContext`: `traceContext()`, immutable `createRequestTraceScope()` with `child()` and `with()`, and `skipRequestTrace()`. Existing contexts are copied, never mutated, and the request context is read without side effects.
- Diagnostics NRT001–NRT015 with severity, confidence (`confirmed`, `inferred`, `unknown`), suggestions, trace IDs and details: duplicate requests, request storms, slow and very slow requests, cancellations, retries, HTTP errors, long-pending requests, excessive concurrency, repeated endpoint failures, unattributed requests, possible transport failures and timeouts, repeated mutations, incomplete traces, response parsing errors and storage capacity. Identical diagnostics share a cooldown.
- Retry recognition with three levels of evidence: explicit `retryGroup` (confirmed), the same `HttpRequest` re-executed after a failure (inferred), and an equivalent request after a failure (unknown).
- Expectation hints (`expect: ['polling' | 'duplicates' | 'long-running' | 'cancellation' | 'retries']`) and endpoint templates (`endpoint`).
- `RequestTraceService`: signals `history`, `latestTrace`, `pendingRequests`, `statistics`, `diagnostics`, `enabled`, `activeRequestCount`; streams `traces$`, `diagnostics$`; queries, endpoint and source statistics (by source, component, service, feature or method), percentiles, `waterfall()`, `exportJSON()`, `analyzePending()`, `printSummary()`, `clearHistory()`, `clearDiagnostics()`, `enable()`, `disable()`.
- Console reporter (grouped, collapsed, plain, JSON; level, errors only, code filter, cancellation and per-trace logging) and `provideRequestTraceReporter()` for custom reporters, with exception isolation and recursion protection.
- Privacy by default: query values, fragments, URL credentials, ids, UUIDs, hashes, e-mails and tokens removed; sensitive keys redacted; labels sanitized; error bodies, messages and stacks excluded; custom `urlSanitizer` that fails closed.
- Filtering: `includeUrls`, `excludeUrls`, `excludeMethods`, a custom `filter` predicate and per-request opt-out.
- Validated configuration with safe defaults and hard caps; disabled in production unless `productionEnabled: true`; SSR settings (`server.enabled`, `server.console`).
- `formatTrace()`, `formatDiagnostic()`, `formatWaterfall()`.
- Standalone playground with 20 scenarios and a dashboard, backed by a local mock backend.

### Behaviour guarantees (tested)

- Requests, events, values and errors pass through unchanged; no subscriptions are added. Each RxJS scenario (map, tap, catchError, retry, switchMap, mergeMap, concatMap, exhaustMap, share, shareReplay, takeUntil, timeout) gives identical results and the same backend requests with and without the interceptor.
- Unsubscribing after the response (`take(1)`, `firstValueFrom()`) is success, not cancellation. Teardown after an error or completion is not cancellation.
- A parent and child `HttpClient` both registering the interceptor trace each request once.
- State is per application; concurrent SSR renders are isolated, and traces are never serialized into hydration state.

### Verified

- Angular 20.3.36 (TypeScript 5.9.3), 21.2.28 (TypeScript 5.9.3) and 22.3.4 (TypeScript 6.0.3): 146 / 146 tests against the installed tarball, library type-check and consumer production build pass for each.
- 146 tests in the workspace; line coverage 99.63 %, branch coverage 96.57 %.

### Measured

- Incremental gzip (Angular CLI production build): core 11,911 B (design target 5,120 B, not met); core with `RequestTraceService` 14,463 B; full public API 14,934 B (design target 12,288 B, not met).
- Mean cost per traced execution 16.3 µs against 0.6 µs with tracing disabled and 0.3 µs for the synchronous backend alone (Node 24.18, Intel Core i7-10870H).
- Heap growth stays flat once the history is full (50,000 executions measured).

### Known limitations

See [docs/limitations.md](docs/limitations.md): attribution requires instrumentation; executions are not necessarily network requests; `fetch()`, `XMLHttpRequest` and `HttpBackend` calls are not traced; interceptor order affects retry and cache visibility; redaction is heuristic; the core bundle exceeds its 5 KB design target.

[0.1.0]: https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-ngrequesttrace/releases/tag/v0.1.0
