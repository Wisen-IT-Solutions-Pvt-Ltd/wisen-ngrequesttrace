# Custom reporters

```typescript
export interface RequestTraceReporter {
  report(trace: FinishedRequestTrace): void;      // every finished trace
  diagnostic?(diagnostic: RequestDiagnostic): void; // every stored diagnostic
}
```

Register any number of reporters:

```typescript
provideRequestTraceReporter({ report: (t) => t.status === 'error' && console.log(t) });
provideRequestTraceReporter(() => {
  const logger = inject(MyLogger);
  return { report: (t) => logger.debug('http', t), diagnostic: (d) => logger.warn(d.code, d.message) };
});
```

## Guarantees

- Reporters receive frozen, sanitized, JSON-serializable data only.
- A reporter exception is caught. A warning is printed once per reporter, and the request and other reporters are unaffected.
- Requests a reporter starts **synchronously** inside `report`/`diagnostic` are not traced (no recursion). For asynchronous requests (after `setTimeout`, batching), add `context: skipRequestTrace()`.
- The built-in console reporter is just another reporter; `console: false` removes it.

## Integrating with logging or observability platforms

The library ships no SDKs and sends nothing. If you forward data, you decide where it goes and you own its privacy:

```typescript
provideRequestTraceReporter(() => {
  const http = inject(HttpClient);
  const batch: FinishedRequestTrace[] = [];
  return {
    report(t) {
      batch.push(t);
      if (batch.length >= 20) {
        const body = batch.splice(0);
        http.post('/internal/http-traces', body, { context: skipRequestTrace() }).subscribe();
      }
    },
  };
});
```

For OpenTelemetry, map `trace.method`, `trace.endpoint`, `trace.durationMs` and `trace.responseStatus` onto span attributes in your own reporter. Automatic OpenTelemetry integration is deliberately out of scope.

Streams are an alternative to reporters: `inject(RequestTraceService).traces$` and `diagnostics$`.
