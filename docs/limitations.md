# Known limitations

- **Attribution needs instrumentation.** Without `traceContext()` or a scope the source is `Unknown`. The library does not infer components from stack traces or class names.
- **Executions are not network requests.** A trace is one run of the interceptor chain. Caches, the transfer cache and synthetic responses produce traces without network activity; `sentEventObserved` is only a hint.
- **Only HttpClient.** `fetch()`, `XMLHttpRequest`, `navigator.sendBeacon`, WebSockets and requests sent with `HttpBackend` directly bypass interceptors and are not traced.
- **Interceptor order matters.** A cache before the tracing interceptor hides cache hits; a retrying interceptor after it hides attempts; a cloning interceptor before it lowers retry confidence to `unknown`.
- **Duplicates and storms are patterns, not defects.** Polling, refreshes and fan-out can be intended; mark them with `expect`.
- **Duration is not server time.** It includes inner interceptors, network, queuing and decoding.
- **Cancellation causes are unknown.** The interceptor sees an unsubscribe, not who unsubscribed.
- **Privacy is heuristic.** Path segments with names or other personal data that do not look like ids or tokens are kept. Developer-supplied labels can contain anything.
- **Progress and redirects depend on the backend.** The fetch backend reports no upload progress. `redirected` is reported by the fetch backend; otherwise it is inferred from a changed response URL.
- **Retry recognition** needs the same request object, an explicit `retryGroup`, or an equivalent request within `retryWindowMs` after a failure.
- **Bundle size.** The core (interceptor, provider, engine, rules and console reporter) is 11.6 KB (11,911 B) gzipped, above the 5 KB design target. Rule texts and the console reporter are part of the core so diagnostics work without extra setup.
- **Statistics are bounded.** Percentiles cover the retained history only; endpoint and source tables group entries beyond 200 as `(other)`.
- **Not a production monitoring tool.** Disabled in production unless explicitly enabled; there is no sampling, persistence or upload.

## Not included in 0.1.0 (by design)

Distributed tracing, automatic OpenTelemetry, dashboards in the cloud, remote log ingestion, browser extensions, proxies, automatic retries, deduplication, caching or throttling, request or response modification, payload capture.
