# Request attribution

Attribution answers "which component and service started this request?". The library only knows what you tell it: it never inspects stack traces, never reads class names and never keeps component or service instances.

## traceContext

```typescript
this.http.get('/api/customers', {
  context: traceContext({ component: 'CustomerListComponent', service: 'CustomerService', method: 'loadCustomers', feature: 'CustomerManagement' }),
});
```

Fields: `component`, `service`, `method`, `operation`, `feature`, `endpoint` (safe template for aggregation, e.g. `GET /api/customers/:id`), `correlationId`, `retryGroup`, `tags`, `expect`.

## HttpContext semantics

- `traceContext(source)` creates a new `HttpContext`.
- `traceContext(source, existing)` creates a new context, copies every token of `existing` into it, and merges the attribution already in `existing` with `source` (`source` wins for labels; `tags` and `expect` are combined). `existing` is not modified.
- `HttpContext.set()` mutates in place, so do not share one context object between requests if you also set other tokens on it later.
- The interceptor reads the context with `has()` before `get()`, because `HttpContext.get()` stores the default value of a missing token. The request's context is therefore left exactly as it was.

## Sanitization

Labels are copied, never referenced. Unknown keys are dropped. Control characters become spaces. Labels are capped at `privacy.maxLabelLength` (100) characters, tags at 10 tags of 40 characters. Values that look like e-mail addresses, JWTs or long opaque tokens become `[redacted]`.

## Unknown sources

A request without attribution has no `source` and `attributed: false`. Formatting prints `Source: Unknown`, and statistics group it under `Unknown`. With `reportUnattributed: true`, NRT010 is raised once per endpoint so you can find uninstrumented calls.

## Interceptor order

The tracing interceptor sees requests as they arrive at its position. Registered first, it sees the `HttpRequest` objects created by `HttpClient`, which makes retry recognition reliable and shows cache hits from inner interceptors as executions without a `Sent` event. Registered after an interceptor that clones requests, retries can only be recognised by similarity (`unknown` confidence); registered after a caching interceptor, cache hits are not seen at all.

## Execution, not network request

Each subscription of an `HttpClient` observable runs the interceptor chain once and is traced once. Subscribing twice to the same cold observable produces two executions (and usually two network requests); `share()` or `shareReplay()` produce one. A trace does not prove that a network request happened: caches and synthetic responses produce traces too.
