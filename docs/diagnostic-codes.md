# Diagnostic codes

Codes are stable. Each diagnostic is JSON-serializable:

```typescript
interface RequestDiagnostic {
  code: 'NRT001' | … | 'NRT015';
  severity: 'info' | 'warning' | 'error';
  confidence: 'confirmed' | 'inferred' | 'unknown';
  title: string;
  message: string;
  suggestions: readonly string[];
  traceIds: readonly string[];
  timestamp: number;          // epoch ms
  endpoint?: string;
  details?: Record<string, string | number | boolean | readonly string[]>;
}
```

**Confidence**: `confirmed` was observed directly; `inferred` follows from a strong signal; `unknown` is a possible pattern.

**Deduplication**: diagnostics with the same key (code plus endpoint, fingerprint or retry attempt) are stored and reported at most once per `diagnosticCooldownMs` (5000 ms). Repeats are still attached to their trace's `diagnostics` (except global storm and concurrency warnings) and counted in `statistics().suppressedDiagnostics`.

| Code | Title | Severity | Confidence | Raised when | Details |
|---|---|---|---|---|---|
| NRT001 | Possible duplicate requests | warning | inferred | `duplicateThreshold` exact matches within `duplicateWindowMs` (GET/HEAD) | `matchingExecutions`, `windowMs`, `sources` |
| NRT002 | HTTP request storm | warning | inferred | `stormDetection.threshold` executions within `windowMs`, globally or per endpoint | `observedExecutions`, `topEndpoint`, `topEndpointExecutions`, `countIsLowerBound` |
| NRT003 | Slow request / Very slow request | warning / error | confirmed | Successful or failed execution took at least the threshold | `durationMs`, `thresholdMs`, `source` |
| NRT004 | Request cancelled | info | confirmed | Unsubscribed before completion (cause not claimed) | `elapsedMs`, `source`, `expected` |
| NRT005 | Retry activity | info / warning | confirmed / inferred / unknown | Attempt 2+ of a recognised retry | `attempts`, `finalOutcome` |
| NRT006 | HTTP request failed | error | confirmed (HTTP status) / unknown (other errors) | HTTP 4xx/5xx, or an error thrown in the chain | `status`, `kind`, `durationMs`, `source` |
| NRT007 | Long-running pending request | warning | confirmed | Pending past `pendingThreshold` (checked on demand) | `elapsedMs`, `source` |
| NRT008 | Excessive request concurrency | warning | confirmed | More than `maxConcurrencyThreshold` active | `active`, `threshold`, `endpoints` |
| NRT009 | Repeated endpoint failures | error | confirmed | `repeatedFailureThreshold` consecutive failures of one endpoint | `consecutiveFailures` |
| NRT010 | Unattributed request | info | confirmed | `reportUnattributed: true`, once per endpoint | |
| NRT011 | Possible transport failure / Possible timeout | error | inferred | Status 0, or a timeout signal | `status`, `kind` |
| NRT012 | Repeated mutation request | warning | inferred | Like NRT001 for POST/PUT/PATCH/DELETE with `analyzeMutations` | as NRT001 |
| NRT013 | Incomplete request trace | warning / info | confirmed | Completed without a response (warning), or destroyed while pending (info) | `elapsedMs`, `destroyed` |
| NRT014 | Response parsing error | error | confirmed / inferred | 2xx response whose body could not be decoded | `status` |
| NRT015 | Diagnostic storage capacity exceeded | warning | confirmed | `maxActiveTraces` reached, or endpoint/source tables full | `limit` |

## Suggestions per HTTP status (NRT006)

| Status | Suggestion |
|---|---|
| 400 | Review request parameters and payload format. |
| 401 | Check authentication state; the session or token may have expired. |
| 403 | Check the permissions of the current user for this resource. |
| 404 | Verify the endpoint URL and resource identifiers. |
| 409 | Check for conflicting concurrent updates or duplicate submissions. |
| 422 | Review request validation and server requirements. |
| 429 | The server is rate limiting: reduce request frequency or add backoff. |
| 500 | Inspect server logs for this request. |
| 502 | A gateway or proxy received an invalid upstream response: check upstream health. |
| 503 | The service is unavailable or overloaded: check service health. |
| 504 | A gateway timed out waiting upstream: check upstream latency. |

Status 0 is never presented as a CORS failure: JavaScript cannot see the cause.

Each rule has its own tests in `tests/integration` (one `describe` block per area) and `tests/unit/core.test.ts`.
