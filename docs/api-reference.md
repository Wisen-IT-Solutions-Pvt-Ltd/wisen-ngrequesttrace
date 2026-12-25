# API reference

## Providers and interceptor

| API | Description |
|---|---|
| `requestTraceInterceptor: HttpInterceptorFn` | Traces each execution passing through it. |
| `withRequestTrace(): HttpFeature<HttpFeatureKind.Interceptors>` | Same as `withInterceptors([requestTraceInterceptor])`. |
| `provideRequestTrace(config?: RequestTraceConfig): EnvironmentProviders` | Configuration (see [configuration](configuration.md)). Optional. |
| `provideRequestTraceReporter(reporter \| () => reporter): EnvironmentProviders` | Adds a reporter. |

## Attribution

| API | Description |
|---|---|
| `traceContext(source, existing?): HttpContext` | New context with attribution; copies `existing`. |
| `createRequestTraceScope(source): RequestTraceScope` | `{ source, context(extra?, existing?), child(extra), with(extra?) }`, frozen. |
| `skipRequestTrace(existing?): HttpContext` | New context that excludes the request. |

## RequestTraceService (`providedIn: 'root'`)

| Member | Type | Description |
|---|---|---|
| `enabled` | `Signal<boolean>` | Whether new executions are traced. |
| `history` | `Signal<readonly FinishedRequestTrace[]>` | Retained finished traces, oldest first. |
| `latestTrace` | `Signal<FinishedRequestTrace \| undefined>` | |
| `pendingRequests` | `Signal<readonly PendingRequestTrace[]>` | Elapsed as of the last change. |
| `activeRequestCount` | `Signal<number>` | |
| `diagnostics` | `Signal<readonly RequestDiagnostic[]>` | Stored diagnostics, oldest first. |
| `statistics` | `Signal<RequestStatistics>` | |
| `traces$` | `Observable<FinishedRequestTrace>` | Completes on destroy. |
| `diagnostics$` | `Observable<RequestDiagnostic>` | Completes on destroy. |
| `getTrace(id)` | `RequestTrace \| undefined` | Finished trace or pending snapshot. |
| `getTraces(filter?)` | `readonly RequestTrace[]` | Retained + pending. |
| `getPendingRequests(filter?)` | `readonly PendingRequestTrace[]` | Elapsed computed now. |
| `analyzePending()` | `readonly PendingRequestTrace[]` | Raises NRT007; returns flagged executions. |
| `getDiagnostics(filter?)` | `readonly RequestDiagnostic[]` | |
| `getEndpointStatistics()` | `readonly EndpointStatistics[]` | Most frequent first. |
| `getSourceStatistics(by?)` | `readonly SourceStatistics[]` | `'source' \| 'component' \| 'service' \| 'feature' \| 'method'`. |
| `getStatistics()` | `RequestStatistics` | |
| `waterfall(filter?)` | `RequestWaterfall` | Newest 100 by default. |
| `exportJSON(options?)` | `string` | `{ includePending, includeDiagnostics, includeStatistics, filter, pretty }`. |
| `printSummary()` | `void` | `console.table` of endpoints and sources. |
| `clearHistory()` | `void` | Clears traces, statistics and analysis windows; active executions continue. |
| `clearDiagnostics()` | `void` | Clears diagnostics and cooldowns. |
| `enable()` | `boolean` | False if not allowed (production without opt-in, or server disabled). |
| `disable()` | `void` | In-flight executions still finish and are recorded. |

## Formatting

`formatTrace(trace)`, `formatDiagnostic(diagnostic)`, `formatWaterfall(waterfall, width = 40)` return plain text.

## Filters

```typescript
interface RequestTraceFilter {
  status?: RequestTraceStatus | readonly RequestTraceStatus[];
  method?: string; endpoint?: string; urlIncludes?: string;
  component?: string; service?: string; feature?: string; correlationId?: string;
  minDurationMs?: number; since?: number; code?: RequestDiagnosticCode; hasDiagnostics?: boolean; limit?: number;
}
interface PendingRequestFilter { olderThanMs?: number; endpoint?: string; component?: string; service?: string }
interface DiagnosticFilter { code?: RequestDiagnosticCode | readonly RequestDiagnosticCode[]; severity?: DiagnosticSeverity; confidence?: DiagnosticConfidence; traceId?: string; since?: number; limit?: number }
```

## Trace model

`RequestTrace = PendingRequestTrace | CompletedRequestTrace | FailedRequestTrace` (discriminated by `status`). Common fields: `schemaVersion`, `id`, `method`, `url`, `endpoint`, `source?`, `attributed`, `startedAt`, `responseStatus?`, `responseUrl?`, `redirected?`, `uploadedBytes?`, `downloadedBytes?`, `totalBytes?`, `sentEventObserved`, `eventCount`, `attempt`, `retryGroupId?`, `retryEvidence?`, `diagnostics`. Pending traces add `elapsedMs`; finished ones add `endedAt` and `durationMs`; failed ones add `error: SanitizedRequestError` (`kind`, `confidence`, `status?`, `statusText?`, `name?`, `message?`, `stack?`). All exported objects are frozen and JSON-serializable.
