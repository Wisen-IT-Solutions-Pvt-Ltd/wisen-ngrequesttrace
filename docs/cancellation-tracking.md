# Cancellation tracking (NRT004)

An execution is **cancelled** when its subscriber unsubscribes before it errors, completes, or delivers its `HttpResponse`.

| Situation | Status |
|---|---|
| `switchMap` replaces a pending request | cancelled |
| `takeUntilDestroyed`, `AsyncPipe` on destroy, `takeUntil`, manual `unsubscribe()` | cancelled |
| An RxJS `timeout()` after `http.get()` fires | cancelled (the subscriber unsubscribes) |
| `take(1)`, `firstValueFrom()` after the response arrived | success |
| Error | error (teardown after an error is not a cancellation) |
| Completion without an `HttpResponse` (an interceptor returned `EMPTY`) | incomplete (NRT013) |
| Application or injector destroyed while pending | incomplete (NRT013, info) |

NRT004 is `info`. The interceptor cannot see *why* the subscriber unsubscribed, so the message says the cause is not visible rather than guessing "component destroyed" or "switchMap". Cancellation is often desirable (type-ahead search).

Options: `detectCancellation: false` turns NRT004 off; `expect: ['cancellation']` marks it expected; the console prints cancellations only with `console.logCancelled: true`. Progress received before cancellation (`downloadedBytes`) is kept in the trace.
