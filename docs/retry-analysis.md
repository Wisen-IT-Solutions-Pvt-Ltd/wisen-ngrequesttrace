# Retry analysis (NRT005)

The library never retries. It recognises retry activity and says how sure it is.

| Evidence | Confidence | Condition |
|---|---|---|
| `explicit` | confirmed | Same `retryGroup` and the previous execution of the group failed, within `retryWindowMs`. |
| `same-request` | inferred | The same `HttpRequest` object executes again after its previous execution failed. |
| `similar` | unknown | An exactly equivalent request starts within `retryWindowMs` (5 s) after one failed. |

Each retried trace has `attempt` (2, 3, …), `retryGroupId` and `retryEvidence`. NRT005 is raised for every attempt from the second on, with the attempt list (`Attempt 1: 503 — 240 ms`) and the outcome so far. Severity is `info` on success and `warning` on failure or when attempts exceed `maxRetryAttempts` (3). `expect: ['retries']` keeps it at `info`.

## Where the retry operator sits

| Setup | What is traced |
|---|---|
| `http.get(...).pipe(retry(2))` in your code | Every attempt; `same-request` (HttpClient re-runs the chain with the same request object). |
| Retrying interceptor registered **before** the tracing interceptor | Every attempt; `same-request` (the retrying interceptor re-subscribes the tracing interceptor's observable). |
| Retrying interceptor registered **after** the tracing interceptor | One execution with the final outcome; inner attempts are invisible. |
| An interceptor before the tracing one clones the request per attempt | Every attempt, but only `similar` (unknown confidence), unless you use `retryGroup`. |

## Explicit retry groups

```typescript
this.http.get('/api/products', { context: traceContext({ retryGroup: 'load-products' }) }).pipe(retry({ count: 2, delay: 500 }));
```

A group continues only after a failure, and only while executions of it are not running concurrently, so a later, unrelated call with the same group ID after a success starts a new sequence.

## What is never a retry

Repeated subscriptions without a preceding failure, and similar requests after a success, are not classified as retries. No counters are stored in `HttpContext`, so concurrent subscriptions cannot corrupt each other's attempt numbers.
