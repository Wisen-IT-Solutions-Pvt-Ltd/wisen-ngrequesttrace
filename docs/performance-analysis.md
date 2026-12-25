# Performance analysis

## Slow requests (NRT003)

`slowRequestThreshold` (1000 ms) raises a warning, `verySlowRequestThreshold` (5000 ms) an error. `endpointThresholds` override both per URL pattern (first match wins); `longRunningUrls` and `expect: ['long-running']` disable slow and pending analysis. Cancelled and incomplete executions are never reported as slow.

### What the duration measures

`performance.now()` (monotonic) from the moment the execution is subscribed at the tracing interceptor until it completes or errors. That includes:

- interceptors registered after the tracing interceptor,
- retry delays inside them,
- network latency and server time,
- browser connection queuing and scheduling,
- response decoding,
- or the time a synthetic response took.

It is not server processing time. Compare with the browser Network tab when you need the breakdown.

## Pending requests (NRT007)

`getPendingRequests({ olderThanMs })` computes elapsed time on demand. NRT007 is raised by `analyzePending()` and whenever another request starts; the library has no timers. Exclude long polling, streaming, uploads, downloads and reports.

## Concurrency (NRT008)

Raised when more than `maxConcurrencyThreshold` (10) executions are active. `statistics().maxConcurrency` keeps the session maximum, and `waterfall()` shows the concurrency at the start of each execution.

## Waterfall

`waterfall({ limit })` returns JSON entries (`startMs`, `endMs`, `durationMs`, `concurrency`, `group`) relative to the earliest included execution. `formatWaterfall()` turns it into text. Relations between requests come only from explicit `correlationId` or retry groups; start order is not treated as a dependency.

## Statistics

See the README section [Request statistics](https://github.com/Wisen-IT-Solutions-Pvt-Ltd/wisen-ngrequesttrace#request-statistics) for denominators and scope (session totals versus retained history).
