# wisen-ngrequesttrace

**Every HTTP request has a story. Know where it started.**

[Documentation](https://wisen-it-solutions-pvt-ltd.github.io/wisen-ngrequesttrace/) · [npm](https://www.npmjs.com/package/wisen-ngrequesttrace) · [GitHub](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-ngrequesttrace) · [Changelog](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-ngrequesttrace/blob/main/CHANGELOG.md)

`wisen-ngrequesttrace` is a lightweight Angular developer tool that traces every `HttpClient` execution and explains it: which component and service started it, how long it took, whether it failed, was cancelled or retried, and whether the same API is being called repeatedly or in a storm.

It is a functional interceptor plus a signals-based service. It observes and explains HTTP behaviour; it never changes it: no request or response modification, no retries, no caching, no deduplication, and nothing is sent anywhere.

```text
[RequestTrace] WARNING — NRT001 Possible duplicate requests

GET /api/customers

3 matching executions within 500 ms (same method, path and query values).
sources:
  - CustomerListComponent > CustomerService.getCustomers
  - CustomerDashboardComponent > CustomerService.getCustomers
  - CustomerSummaryComponent > CustomerService.getCustomers
Confidence: inferred

Suggestions:
- Check repeated subscriptions (several async pipes or subscribe calls on one observable).
- Consider sharing the result (shareReplay, a signal or a store).
```

## Contents

[The problem](#the-problem) · [Features](#features) · [Installation](#installation) · [Quick start](#quick-start) · [Interceptor registration](#interceptor-registration) · [Component and service attribution](#component-and-service-attribution) · [Request scopes](#request-scopes) · [Duplicate detection](#duplicate-detection) · [Request storms](#request-storm-detection) · [Slow requests](#slow-request-analysis) · [Retries](#retry-analysis) · [Cancellation](#cancellation-analysis) · [Errors](#http-error-analysis) · [Pending requests](#pending-requests) · [Statistics](#request-statistics) · [Waterfall and export](#waterfall-and-json-export) · [Console output](#console-output) · [Privacy](#privacy-configuration) · [Filtering](#request-filtering) · [Custom reporters](#custom-reporters) · [Diagnostic codes](#diagnostic-code-reference) · [SSR](#ssr-support) · [Zoneless](#zoneless-support) · [Compatibility](#angular-compatibility-matrix) · [Performance](#performance-benchmarks) · [API reference](#api-reference) · [Troubleshooting](#troubleshooting) · [FAQ](#frequently-asked-questions) · [Known limitations](#known-limitations) · [Who uses it](#who-uses-it) · [License](#authors-and-license)

## The problem

The browser Network tab tells you *that* `GET /api/customers` ran four times. It does not tell you that three different components each subscribed to it during start-up, that one of those executions was a retry after a 503, or that another was cancelled by a `switchMap`. That context lives in your Angular code, and it is gone by the time the request reaches the network.

`wisen-ngrequesttrace` records that context at the `HttpClient` level, where it is still available, and turns it into specific, actionable diagnostics.

## Features

- **Execution-level tracing.** Every subscription of an `HttpClient` observable is one trace with a unique ID, lifecycle status (`pending`, `success`, `error`, `cancelled`, `incomplete`), monotonic timing, response status, progress bytes and redirect information.
- **Explicit attribution.** Component, service, method, feature, endpoint template, correlation ID and tags through `HttpContext`. Nothing is inferred from class names; unattributed requests say `Source: Unknown`.
- **Reusable, immutable request scopes** with child scopes and component-to-service propagation.
- **Duplicate detection** of exact-equivalent requests (method, path, query values), with a note when the same `HttpRequest` object was re-executed (a repeated subscription).
- **Request storm detection** with a bounded sliding window, endpoint thresholds and exclusions.
- **Slow, very slow and long-pending requests**, with endpoint-specific thresholds.
- **Retry analysis** that separates confirmed retries (explicit group), inferred retries (same request object after a failure) and possible retry patterns.
- **Cancellation tracking** that distinguishes cancellation from completion and never guesses its cause.
- **HTTP error analysis**: confirmed HTTP errors, possible transport failures (status 0, never assumed to be CORS), timeouts, response parsing errors and interceptor errors.
- **Statistics**: totals, rates, average/min/max, median, p95, p99, maximum concurrency, per endpoint and per source.
- **Waterfall data** (JSON) and a text waterfall formatter.
- **Console reporter** (grouped, collapsed, plain or JSON; filter by severity, code, errors only) and **custom reporters**.
- **Privacy by default**: query values, fragments, credentials, ids and tokens removed before anything is stored.
- **Signals and observables**: `history`, `pendingRequests`, `statistics`, `diagnostics`, `traces$`, `diagnostics$`.
- **Standalone, zoneless and SSR safe**; per-application state, disabled in production unless you opt in.
- Zero runtime dependencies besides `tslib`; Angular and RxJS are peer dependencies.

### Beyond the basics

A few additions that make day-to-day debugging easier:

- **Expectation hints**: `expect: ['polling' | 'duplicates' | 'long-running' | 'cancellation' | 'retries']` on a request marks behaviour as intended, so the type-ahead search or the long-poll does not produce noise.
- **Endpoint templates**: `endpoint: 'GET /api/customers/:id'` groups statistics and duplicate analysis by a safe template.
- **`withRequestTrace()`**: `provideHttpClient(withRequestTrace())`, built only from public Angular APIs.
- **Synthetic-response hint**: `sentEventObserved` tells you whether a backend `Sent` event was seen, which helps spot cache hits and synthetic responses.
- **`take(1)` and `firstValueFrom()` aware**: unsubscribing after the response arrived is recorded as success, not cancellation.
- **Duplicate-registration detection**: a parent and child `HttpClient` that both register the interceptor trace each request once and print one warning.
- **`analyzePending()`, `printSummary()`, `formatTrace()`, `formatDiagnostic()`, `formatWaterfall()`** for quick console debugging and tests.

## Installation

```bash
npm install wisen-ngrequesttrace
```

Requires Angular 20, 21 or 22 (`@angular/core` and `@angular/common`) and RxJS 7.4 or later.

## Quick start

```typescript
import { ApplicationConfig } from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRequestTrace, requestTraceInterceptor } from 'wisen-ngrequesttrace';

export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpClient(withInterceptors([requestTraceInterceptor])),
    provideRequestTrace({
      enabled: true,
      slowRequestThreshold: 1000,
      detectDuplicates: true,
      historyLimit: 100,
    }),
  ],
};
```

Every eligible `HttpClient` request is now traced, and warnings appear in the browser console. `provideRequestTrace()` is optional; without it the defaults apply.

Attribute a request:

```typescript
this.http.get('/api/customers', {
  context: traceContext({
    component: 'CustomerListComponent',
    service: 'CustomerService',
    method: 'loadCustomers',
    feature: 'CustomerManagement',
  }),
});
```

```text
[RequestTrace] GET /api/customers

Status: SUCCESS
HTTP: 200
Duration: 245 ms

Component: CustomerListComponent
Service: CustomerService
Method: loadCustomers
Feature: CustomerManagement

Diagnostics: None
```

(Per-request lines like this print with `console: { logTraces: true }`; by default only warnings and errors are printed.)

## Interceptor registration

Either form works; both use only public Angular APIs:

```typescript
provideHttpClient(withInterceptors([requestTraceInterceptor, authInterceptor]));
provideHttpClient(withRequestTrace(), withInterceptors([authInterceptor]));
```

**Order matters.** Interceptors run in registration order, and the tracing interceptor sees what happens *inside* it:

| Registered | What the trace shows |
|---|---|
| First (recommended) | What the application sees. Each retry by the caller or an inner interceptor is visible; cache hits from inner caching interceptors appear as executions without a `Sent` event. Original `HttpRequest` objects, so retries are recognised reliably. |
| After a caching interceptor | Cache hits answered by the outer cache are not traced at all. |
| After a retrying interceptor | Each attempt is traced separately. |
| Before a retrying interceptor | Only the final outcome is traced; inner attempts are invisible. |

Angular de-duplicates the same interceptor function within one `provideHttpClient()`. If a parent and a child `HttpClient` (`withRequestsMadeViaParent()`) both register it, each request is traced once and a single warning is printed.

## Component and service attribution

Attribution is explicit, through Angular's `HttpContext`:

```typescript
interface RequestTraceSource {
  component?: string;
  service?: string;
  method?: string;
  operation?: string;
  feature?: string;
  endpoint?: string;       // safe template used for aggregation
  correlationId?: string;
  retryGroup?: string;     // explicit retry correlation
  tags?: readonly string[];
  expect?: readonly ('polling' | 'duplicates' | 'long-running' | 'cancellation' | 'retries')[];
}
```

`traceContext(source, existingContext?)` returns a **new** `HttpContext`. When you pass an existing context, its tokens are copied and the original is left unchanged; attribution already in it is merged, with the new values winning. Labels are sanitized (control characters removed, length capped, token- and e-mail-like values redacted).

The library never retains component or service instances and never infers attribution from class names. A request without metadata is reported as `Source: Unknown` (optionally as NRT010, `reportUnattributed: true`).

## Request scopes

```typescript
const customerTrace = createRequestTraceScope({ service: 'CustomerService', feature: 'Customers' });

@Injectable({ providedIn: 'root' })
export class CustomerService {
  private readonly http = inject(HttpClient);

  // The caller passes its own attribution: component-to-service propagation.
  getCustomers(caller?: RequestTraceSource) {
    return this.http.get('/api/customers', {
      context: customerTrace.context({ ...caller, method: 'getCustomers' }),
    });
  }
}

// In a component:
this.customers.getCustomers({ component: 'AdminCustomerComponent' });

// Derived scope; the parent is unchanged:
const adminTrace = customerTrace.child({ component: 'AdminCustomerComponent' });
```

Scopes are frozen. There is no global "current component" state, so scopes are safe under concurrent requests and SSR. No decorators and no compiler transforms are involved.

## Duplicate detection

```typescript
provideRequestTrace({ detectDuplicates: true, duplicateWindowMs: 500, duplicateThreshold: 3 });
```

Two executions match when they have the same method, path and query values (in any order). The values of sensitive query keys are left out of the comparison, and request bodies are never read. Matching uses a short-lived in-memory hash and keeps no URLs. By default only `GET` and `HEAD` are analysed; `analyzeMutations: true` adds `POST`, `PUT`, `PATCH` and `DELETE` (NRT012), and the message states that bodies were not compared.

Matching on endpoint level only (for example the same path with different `page` values) is not reported as a duplicate. Recognised retries are not counted as duplicates. When some matches re-executed the same `HttpRequest` object, the message says so: that is the signature of one observable subscribed more than once.

Mark intended repetition with `expect: ['polling']` or `['duplicates']`, or provide your own fingerprint:

```typescript
provideRequestTrace({ fingerprint: (req) => (req.url.startsWith('/api/search') ? null : `${req.method} ${req.url}`) });
```

Duplicate patterns are possible problems, not proven defects. The library never suppresses, merges, caches or cancels requests.

## Request storm detection

```typescript
provideRequestTrace({
  stormDetection: {
    threshold: 20,
    windowMs: 1000,
    exclude: ['/api/heartbeat'],
    endpoints: [{ pattern: '/api/notifications', threshold: 5 }],
  },
});
```

A bounded sliding window (no timers) counts observed executions. NRT002 names the most frequent endpoint and lists possible causes, each marked as a hypothesis. When the window is full, the count is reported as a lower bound. Counts are intercepted executions, not confirmed network requests.

## Slow request analysis

```typescript
provideRequestTrace({
  slowRequestThreshold: 1000,
  verySlowRequestThreshold: 5000,
  endpointThresholds: [
    { pattern: '/api/reports', slowThreshold: 5000 },
    { pattern: '/api/customers', slowThreshold: 500 },
  ],
  longRunningUrls: ['/api/export'],
});
```

Durations use `performance.now()` where available. They are measured at the interceptor and include later interceptors, retry delays inside it, network latency, browser scheduling and response processing. They are not server processing time.

## Retry analysis

The library never retries. It recognises retries with three levels of evidence:

| Evidence | Confidence | How |
|---|---|---|
| `explicit` | confirmed | Executions share `retryGroup` and the previous one failed. |
| `same-request` | inferred | The same `HttpRequest` object runs again after a failure (RxJS `retry()` on the caller or in an outer interceptor). |
| `similar` | unknown | An equivalent request starts within `retryWindowMs` after a failure (for example when an outer interceptor clones requests). |

```typescript
this.http.get('/api/products', { context: traceContext({ retryGroup: 'load-products' }) }).pipe(retry(2));
```

```text
[RequestTrace] INFO — NRT005 Retry activity
GET /api/products
3 observed attempts of GET /api/products, recognised by an explicit retry group. Final outcome so far: Success.
attempts:
  - Attempt 1: 503 — 240 ms
  - Attempt 2: 503 — 310 ms
  - Attempt 3: success — 185 ms
```

Repeated subscriptions without a preceding failure are never classified as retries. See [docs/retry-analysis.md](https://wisen-it-solutions-pvt-ltd.github.io/wisen-ngrequesttrace/retry-analysis.html) for retry operators upstream and downstream of the interceptor.

## Cancellation analysis

An execution is `cancelled` when it is unsubscribed before it errors, completes or delivers its response: `switchMap`, `takeUntilDestroyed`, `AsyncPipe` on destroy, manual `unsubscribe()`. Completion and errors are never counted as cancellation, and neither is `take(1)` or `firstValueFrom()` after the response.

NRT004 is informational. The cause is not visible to an interceptor, so the library does not claim one. Mark expected cancellations (`expect: ['cancellation']`) or turn the diagnostic off (`detectCancellation: false`). The console prints cancellations only with `console.logCancelled: true`.

## HTTP error analysis

| Situation | Code | Confidence |
|---|---|---|
| HTTP 4xx/5xx | NRT006 with a status-specific suggestion (400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504) | confirmed |
| Status 0 | NRT011 possible transport failure (network, DNS, blocked request, CORS, unavailable server) | inferred |
| Timeout progress event or `TimeoutError` | NRT011 possible timeout | inferred |
| 2xx body that could not be decoded | NRT014 response parsing error | confirmed or inferred |
| Error thrown in the interceptor chain | NRT006 | unknown |
| The same endpoint failing repeatedly | NRT009 | confirmed |

Error bodies, raw error objects and messages are not kept (messages and stacks only with explicit opt-in). Errors are passed to your code unchanged.

## Pending requests

```typescript
const trace = inject(RequestTraceService);
trace.pendingRequests();                          // signal
trace.getPendingRequests({ olderThanMs: 5000 });  // elapsed time computed now
trace.analyzePending();                           // raises NRT007 for long ones
```

Elapsed times are computed on demand, and new requests also trigger the check: there are no timers or polling. Long requests are not assumed to be defects; exclude long polling, streams, uploads and reports with `longRunningUrls`, `endpointThresholds[].pendingThreshold` or `expect: ['long-running']`.

## Request statistics

```typescript
trace.statistics();             // signal: totals, rates, durations, percentiles, max concurrency
trace.getEndpointStatistics();  // per endpoint: count, avg, max, errors, cancellations, failure streak
trace.getSourceStatistics();    // 'source' | 'component' | 'service' | 'feature' | 'method'
trace.printSummary();           // console.table of both
```

Counters are **session totals** since start or the last `clearHistory()`. Average, minimum and maximum duration cover successful and failed executions in the session. Median, p95 and p99 are computed on demand over successful and failed executions in the **retained history**. Error rate and cancellation rate are `failed / finished` and `cancelled / finished`, where finished = success + failed + cancelled + incomplete. Endpoint and source tables are bounded (200 entries each, the rest grouped as `(other)`). All counts are intercepted executions, not physical network requests.

## Waterfall and JSON export

```typescript
const w = trace.waterfall({ limit: 20 });   // JSON: startMs, endMs, durationMs, concurrency, group
console.log(formatWaterfall(w));
```

```text
GET /api/config        0ms ─────── 120ms
GET /api/customers      20ms ─────────────────── 380ms
GET /api/permissions           125ms ─── 200ms
```

Groups come only from explicit `correlationId` or retry groups; the library never infers dependencies from start order.

`trace.exportJSON({ pretty: true })` returns the retained traces, pending executions, diagnostics and statistics as sanitized, versioned JSON (`schemaVersion: 1`). Nothing is uploaded.

## Console output

```typescript
provideRequestTrace({
  console: {
    enabled: true,
    collapsed: true,         // console.groupCollapsed
    format: 'grouped',       // 'grouped' | 'plain' | 'json'
    level: 'warning',        // minimum diagnostic severity
    errorsOnly: false,
    codes: undefined,        // e.g. ['NRT001'] for duplicates only, ['NRT003'] for slow only
    logCancelled: false,
    logTraces: false,        // print every finished request
  },
});
```

Output is plain text and readable in browsers and Node.js. Server-side rendering prints nothing unless `server: { console: true }`.

## Privacy configuration

Privacy is on by default and applied before anything is stored, exported or reported:

```typescript
provideRequestTrace({
  privacy: {
    includeQueryParams: false,    // values become *, keys stay
    includeFragments: false,
    includeErrorMessages: false,
    includeErrorStack: false,
    redactPathParameters: true,   // ids, UUIDs, hashes and tokens in the path
    redactKeys: ['ssn'],          // added to the built-in list
    urlSanitizer: (raw, sanitized) => sanitized.replace(/\/tenants\/[^/]+/, '/tenants/:tenant'),
  },
});
```

`/api/customers/42/orders?token=abc#x` is stored as `/api/customers/:id/orders?token=*`. Headers, cookies, request bodies, response bodies and raw errors are never captured. Embedded URL credentials are removed, and the segment after a sensitive key (`/reset-password/<value>`) is redacted. If sanitization fails, or a custom sanitizer throws or returns a non-string, the URL is stored as `[unavailable]` (fail closed).

Arbitrary URL paths and developer-supplied labels cannot be guaranteed free of personal data. Review what your application puts into URLs. See [docs/privacy.md](https://wisen-it-solutions-pvt-ltd.github.io/wisen-ngrequesttrace/privacy.html).

## Request filtering

```typescript
provideRequestTrace({
  includeUrls: ['/api/'],
  excludeUrls: ['/api/health', '/api/heartbeat', /\/analytics\//],
  excludeMethods: ['OPTIONS'],
  filter: (req, source) => source?.feature !== 'Telemetry',
});

this.http.get('/api/health', { context: skipRequestTrace() });
```

Precedence, first match wins: `skipRequestTrace()` > tracing disabled > `excludeMethods` > `includeUrls` (when set, a URL must match) > `excludeUrls` > `filter`. Strings are substring matches (no regex cost), and regular expressions are allowed. A throwing `filter` skips that request, which is otherwise unaffected. Excluded requests leave no trace data.

## Custom reporters

```typescript
provideRequestTraceReporter({
  report(trace) {
    if (trace.status === 'error') console.log(trace);
  },
  diagnostic(d) {
    myLogger.warn(d.code, d.message);
  },
});

// Or a factory that can inject:
provideRequestTraceReporter(() => {
  const http = inject(HttpClient);
  return { report: (t) => http.post('/internal/log', t, { context: skipRequestTrace() }).subscribe() };
});
```

Reporters receive frozen, sanitized data. Several reporters can be registered. An exception in a reporter is caught (with one console warning) and never affects the request. Requests a reporter starts synchronously are not traced, which prevents recursion; mark asynchronous ones with `skipRequestTrace()`. Integrations with logging or observability platforms are yours to write; the library ships no SDKs. See [docs/custom-reporters.md](https://wisen-it-solutions-pvt-ltd.github.io/wisen-ngrequesttrace/custom-reporters.html).

## Diagnostic code reference

| Code | Title | Severity | Confidence |
|---|---|---|---|
| NRT001 | Possible duplicate requests | warning | inferred |
| NRT002 | HTTP request storm | warning | inferred |
| NRT003 | Slow request / Very slow request | warning / error | confirmed |
| NRT004 | Request cancelled | info | confirmed |
| NRT005 | Retry activity | info / warning | confirmed / inferred / unknown |
| NRT006 | HTTP request failed | error | confirmed / unknown |
| NRT007 | Long-running pending request | warning | confirmed |
| NRT008 | Excessive request concurrency | warning | confirmed |
| NRT009 | Repeated endpoint failures | error | confirmed |
| NRT010 | Unattributed request (opt-in) | info | confirmed |
| NRT011 | Possible transport failure / Possible timeout | error | inferred |
| NRT012 | Repeated mutation request (opt-in) | warning | inferred |
| NRT013 | Incomplete request trace | warning / info | confirmed |
| NRT014 | Response parsing error | error | confirmed / inferred |
| NRT015 | Diagnostic storage capacity exceeded | warning | confirmed |

Identical diagnostics are stored and reported at most once per `diagnosticCooldownMs` (default 5000 ms). Suppressed repeats are still attached to their traces and counted in `statistics().suppressedDiagnostics`. Details: [docs/diagnostic-codes.md](https://wisen-it-solutions-pvt-ltd.github.io/wisen-ngrequesttrace/diagnostic-codes.html).

## SSR support

State belongs to each application's root injector, so concurrent server renders never share traces (verified by a concurrent `renderApplication` test). The library touches no `window`, `document` or storage. Traces are never written to hydration state or transferred to the browser. On the server, tracing is on and console output is off by default (`server: { enabled, console }`). Responses served by Angular's HTTP transfer cache come from an interceptor that Angular registers after yours, so they appear as executions without a `Sent` event.

## Zoneless support

The library uses no zone.js APIs. Signals update zoneless change detection directly (verified with `provideZonelessChangeDetection()`, `AsyncPipe`, `toSignal` and `takeUntilDestroyed`). The interceptor reads no signals, so it never creates reactive dependencies inside effects.

## Angular compatibility matrix

Verified by `npm run test:compatibility`. For each version it installs the packed tarball into a clean project, runs the test suite against the installed package, type-checks the source and builds a consumer app with AOT production optimization.

| Angular | TypeScript | Tests against the installed package | Library type-check | Consumer production build | Incremental gzip |
|---|---|---|---|---|---|
| 20.3.36 | 5.9.3 | 146 / 146 passed | pass | pass | 12,004 B |
| 21.2.28 | 5.9.3 | 146 / 146 passed | pass | pass | 12,066 B |
| 22.3.4 | 6.0.3 | 146 / 146 passed | pass | pass | 12,015 B |

Measured on 2026-12-25 (`reports/compatibility.json`). The library is built with Angular 20 in partial compilation mode, which later versions link.

Peer dependency range: `@angular/core` and `@angular/common` `>=20.0.0 <23.0.0`, `rxjs ^7.4.0`.

## Performance benchmarks

Measured on 2026-12-25 with `npm run size` and `npm run benchmark`. The benchmarks use a synchronous controlled backend, so network time is excluded and only the library's own overhead is measured. Raw results are in `reports/`.

**Bundle size** (incremental gzip of a minimal zoneless Angular 20 app built with the Angular CLI in production mode, with and without the library):

| Import set | Gzip | Design target |
|---|---|---|
| Core: `provideRequestTrace` + `requestTraceInterceptor` | 11,911 B | 5,120 B (not met) |
| Core + `traceContext` + `createRequestTraceScope` | 12,148 B | |
| Core + `RequestTraceService` signals | 14,463 B | |
| Full public API | 14,934 B | 12,288 B (not met) |

The core includes the diagnostic rules, their messages, the privacy sanitizer and the console reporter, so diagnostics work with no further setup. `npm run size` enforces these sizes as regression budgets.

**CPU** (mean per operation; Vitest bench, Node 24.18, Intel Core i7-10870H):

| Workload | Mean |
|---|---|
| Synchronous backend alone (baseline) | 0.3 µs |
| Tracing disabled | 0.6 µs |
| Traced execution (all analysis on) | 16.3 µs |
| Duplicate-heavy (same request every time) | 15.7 µs |
| Insertion into a full 10,000-trace history | 15.6 µs |
| 100 / 1,000 / 10,000 observed executions | 1.6 ms / 14.4 ms / 158 ms |
| 100 concurrent executions (start all, complete all) | 1.8 ms |
| `history()` read after a change, 10,000 retained | 0.12 ms |
| `statistics()` read after a change, 10,000 retained (with percentiles) | 0.71 ms |
| `history()` read when unchanged (cached) | < 0.001 ms |

**Memory** (heap growth after forced GC, 50,000 executions over 1,000 distinct URLs): with `historyLimit` 100 the growth stayed around 1.4 to 1.6 MB from 1,000 to 50,000 executions, including the first-run warm-up. With 1,000 it was about 0.5 to 0.6 MB, and with 10,000 about 4.5 MB once the history was full. Absolute numbers vary between runs; the measured property is that memory stops growing once the history is full.

There are no timers, DOM observers, stack captures or body cloning. With the default `historyLimit` of 100, the heap stays flat however many requests run (bounded memory).

## API reference

| Export | Kind | Purpose |
|---|---|---|
| `requestTraceInterceptor` | `HttpInterceptorFn` | The tracing interceptor. |
| `withRequestTrace()` | `HttpFeature` | `withInterceptors([requestTraceInterceptor])`. |
| `provideRequestTrace(config?)` | providers | Configuration. |
| `provideRequestTraceReporter(reporter \| factory)` | providers | Adds a reporter. |
| `RequestTraceService` | service | Signals, streams, queries, statistics, export, enable/disable. |
| `traceContext(source, context?)` | function | Attribution context. |
| `createRequestTraceScope(source)` | function | Reusable immutable scope (`context`, `child`, `with`). |
| `skipRequestTrace(context?)` | function | Per-request opt-out. |
| `formatTrace`, `formatDiagnostic`, `formatWaterfall` | functions | Plain-text formatting. |
| `TRACE_SCHEMA_VERSION` | constant | `1`. |

`RequestTraceService`: signals `history`, `latestTrace`, `pendingRequests`, `statistics`, `diagnostics`, `enabled`, `activeRequestCount`. Observables `traces$`, `diagnostics$`. Methods `getTrace`, `getTraces`, `getPendingRequests`, `analyzePending`, `getDiagnostics`, `getEndpointStatistics`, `getSourceStatistics`, `getStatistics`, `waterfall`, `exportJSON`, `printSummary`, `clearHistory`, `clearDiagnostics`, `enable`, `disable`. Full reference: [docs/api-reference.md](https://wisen-it-solutions-pvt-ltd.github.io/wisen-ngrequesttrace/api-reference.html).

## Troubleshooting

- **Nothing is traced.** Check that the interceptor is registered (`withInterceptors([requestTraceInterceptor])` or `withRequestTrace()`), that you are not in production mode (or set `productionEnabled: true`), and that no filter excludes the URL. Requests made with `HttpBackend` directly, `fetch()` or `XMLHttpRequest` bypass `HttpClient` interceptors.
- **No console output.** Only warnings and errors print by default. Use `console: { level: 'info', logTraces: true }`. On the server, set `server: { console: true }`.
- **Unexpected NRT004 cancellations.** Usually `switchMap` or a destroyed component; mark intended ones with `expect: ['cancellation']`.
- **Retries show as "possible" (unknown confidence).** An interceptor before the tracing interceptor clones the request. Register `requestTraceInterceptor` first or use an explicit `retryGroup`.
- **A cached response is not traced.** The caching interceptor is registered before the tracing interceptor and answers before it runs.
- **`[unavailable]` URLs.** Your `urlSanitizer` threw or returned a non-string.

## Frequently asked questions

**Does it change my requests?** No. It reads `HttpContext` without modifying it (it does not even let `HttpContext.get()` store defaults), passes every event, value and error through unchanged, and adds no subscriptions. The test suite runs each RxJS operator scenario with and without the interceptor and requires identical results.

**Does a trace mean a network request happened?** No. A trace is one execution of the interceptor chain. Caches, the transfer cache and synthetic responses can answer without any network activity. `sentEventObserved` is a hint, not proof.

**Can it tell which component triggered a request automatically?** Not reliably, and it does not guess. Attribution comes from `traceContext()` or a scope.

**Is it safe in production?** It is disabled in production builds unless `productionEnabled: true`, and memory is bounded. Even so, it is a development tool.

**Does it work with class-based interceptors?** Yes, they run in the same chain. The tracing interceptor itself is functional.

## Known limitations

- Exact source attribution requires instrumentation (`traceContext` or scopes).
- `HttpClient` executions are not necessarily physical network requests.
- `fetch()`, `XMLHttpRequest` and `HttpBackend` calls outside `HttpClient` interceptors are not traced.
- Interceptor order decides what retries and caches are visible.
- Duplicate patterns and storms are not necessarily defects.
- Request duration is not backend processing time.
- Privacy sanitization is heuristic and cannot guarantee that URLs or labels are free of personal data.
- Upload progress requires the XHR backend; `fetch` does not report it. `redirected` is reported by the fetch backend, and inferred from the response URL otherwise.
- The core bundle is 11.6 KB gzipped, above the 5 KB design target (see [Performance](#performance-benchmarks)).

More: [docs/limitations.md](https://wisen-it-solutions-pvt-ltd.github.io/wisen-ngrequesttrace/limitations.html).

## Build and test results

146 tests in 16 files: unit tests, integration tests against the real `HttpClient` chain, RxJS behaviour comparisons with and without the interceptor, real XHR and fetch backends against a local server, zoneless components, SSR with concurrent renders and hydration, production mode, package hygiene, and all 20 playground scenarios. Line coverage of the library is 99.63 % and branch coverage 96.57 %. Typecheck and lint are clean. Release notes with all figures: [CHANGELOG](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-ngrequesttrace/blob/main/CHANGELOG.md).

## Contributing

```bash
npm install
npm run validate      # typecheck, lint, tests with coverage, build, size, pack check
npm run playground    # demo app with 20 scenarios and a dashboard at http://localhost:4200
```

See [CONTRIBUTING.md](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-ngrequesttrace/blob/main/CONTRIBUTING.md).

## Who uses it

Wisen IT Solutions uses wisen-ngrequesttrace in its <a href="https://www.javascripttrainingcourses.com/frontend/angular-training/" title="Angular Course">Angular Course</a>. Participants build real HttpClient features and use the traces to see why a dashboard calls the same API three times, how `switchMap` cancels a search request, and where interceptor order changes what a retry looks like. The strictly typed trace model, with discriminated unions, readonly data and `exactOptionalPropertyTypes`, is also a worked example in our <a href="https://www.javascripttrainingcourses.com/typescript-course/" title="TypeScript Course">TypeScript Course</a>. More courses are on the <a href="https://www.javascripttrainingcourses.com/" title="JavaScript Training Courses by Wisen IT Solutions">Wisen IT Solutions home page</a>.

## Support

For bug reports or feature requests, open an issue on [GitHub](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-ngrequesttrace/issues). Report security issues privately to [info@wisenitsolutions.com](mailto:info@wisenitsolutions.com). Please include your `wisen-ngrequesttrace` and Angular versions and, where possible, an export (`exportJSON()`) of the requests involved.

## Authors and license

Kannan Wisen (Kannan Subash) and Gym Prathap, [Wisen IT Solutions](https://www.javascripttrainingcourses.com/ "Wisen IT Solutions"), Chennai, India.

Released under the MIT License. See the `LICENSE` file.
