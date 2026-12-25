# Architecture

```text
HttpClient ──► [outer interceptors] ──► requestTraceInterceptor ──► [inner interceptors] ──► HttpBackend
                                              │ plan (sync, once per call)
                                              │ begin / event / end (per subscription)
                                              ▼
                                      RequestTraceEngine (root injector, internal)
                                      ├─ privacy: sanitize URL, labels, errors
                                      ├─ bounded stores: history ring, diagnostics ring, active map
                                      ├─ analysis: duplicates, storm window, retries, slow, errors, pending, concurrency
                                      ├─ statistics: session counters, bounded endpoint/source tables
                                      └─ reporters: console reporter + custom reporters (isolated)
                                              ▼
                                      RequestTraceService (signals via lazy computed, streams, queries)
```

## The interceptor

1. If the request is already being dispatched by an outer tracing interceptor (parent and child `HttpClient`), pass through and warn once. The chain is invoked synchronously, so a `WeakSet` entry exists only during `next()`.
2. `plan()`: enabled? opt-out? filters? Then sanitize the URL and source and compute keys once per call. Any failure means "do not trace".
3. Call `next(req)` immediately, at the same moment a pass-through interceptor would, so inner interceptors run at the same time and in the same injection context. A synchronous throw is recorded and rethrown.
4. Return an `Observable` that subscribes to the downstream observable exactly once per subscription and forwards every notification unchanged. `begin` runs on subscribe, `event` on each event, `end` on error or complete, and on unsubscribe before either (cancellation, or success if the response was already delivered). `end` deletes the active entry first, so a trace is finalized at most once.

## State and memory

- Ring buffers for history and diagnostics; `Map` for active executions with a cap; bounded `Map`s for duplicate windows (500 keys), retry groups (200), failure chains (200), cooldowns (1000), endpoint and source tables (200 + `(other)`); a ring buffer for the storm window.
- A `WeakMap<HttpRequest, chain>` recognises re-executions without keeping requests alive.
- Signals: one version signal is bumped on start, end and diagnostics; public signals are `computed`s that copy snapshots only when read. The hot path reads a plain boolean, never a signal, so requests inside effects create no reactive dependencies.
- No timers: pending checks and percentiles are computed on demand.

## Isolation

Every engine entry point is wrapped. A failure is counted, one warning is printed, and the request continues. Reporter calls are individually wrapped. Signal writes rejected inside `computed()` are ignored; the next update catches up.

## Why an engine plus a service

The interceptor needs internal methods that are not public API. The service is the stable, documented surface; the engine and its rule, storage, fingerprint and timing code are internal and not exported.
