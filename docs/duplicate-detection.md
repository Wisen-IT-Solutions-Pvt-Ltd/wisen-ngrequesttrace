# Duplicate detection (NRT001, NRT012)

## What counts as a duplicate

Two executions are *exact matches* when method, path and query values (in any order) are equal. The values of sensitive query keys are excluded from the comparison (so `?access_token=a` and `?access_token=b` match), fragments and embedded credentials are ignored, and request bodies are never read or hashed. The comparison key is a 32-bit hash kept only for the duplicate window; it is never exported.

When `duplicateThreshold` (default 2) matches start within `duplicateWindowMs` (default 500 ms), NRT001 lists the trace IDs and the sources of the matches.

*Endpoint-level similarity* (same path, different query values) is not reported as a duplicate. Recognised retries are excluded.

## Repeated subscriptions

If some matches re-executed the *same* `HttpRequest` object, the message says so. That happens when one `HttpClient` observable is subscribed more than once (two `async` pipes, a `subscribe` in a loop), and it is the strongest evidence of an accidental duplicate.

## Mutations

`GET` and `HEAD` are analysed by default. With `analyzeMutations: true`, `POST`, `PUT`, `PATCH` and `DELETE` raise NRT012 *Repeated mutation request*. Since bodies are not compared, the message says the requests may be different operations.

## Intentional repetition

- `traceContext({ expect: ['polling'] })` or `['duplicates']` skips analysis for that request.
- `fingerprint: (req) => string | null` replaces the built-in key; return `null` to skip. A throwing fingerprint is isolated (one warning, analysis skipped).

## Not a defect detector

A duplicate pattern can be intended (a refresh button, two widgets that really need fresh data). The library reports; it never suppresses, merges, caches or cancels requests.
