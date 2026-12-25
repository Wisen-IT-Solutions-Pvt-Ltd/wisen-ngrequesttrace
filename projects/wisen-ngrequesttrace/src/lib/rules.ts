import type { DiagnosticConfidence, DiagnosticSeverity, RequestDiagnostic, RequestDiagnosticCode, RequestTraceSource, SanitizedRequestError } from './models';

export type DiagnosticDraft = Omit<RequestDiagnostic, 'timestamp'>;
type Details = NonNullable<RequestDiagnostic['details']>;

function draft(
  code: RequestDiagnosticCode,
  severity: DiagnosticSeverity,
  confidence: DiagnosticConfidence,
  title: string,
  message: string,
  suggestions: readonly string[],
  traceIds: readonly string[],
  endpoint?: string,
  details?: Details,
): DiagnosticDraft {
  const out: { -readonly [K in keyof DiagnosticDraft]: DiagnosticDraft[K] } = { code, severity, confidence, title, message, suggestions, traceIds };
  if (endpoint) out.endpoint = endpoint;
  if (details) out.details = details;
  return out;
}

/** `CustomerListComponent > CustomerService.loadCustomers`, or `Unknown`. */
export function describeSource(s: RequestTraceSource | undefined): string {
  if (!s) return 'Unknown';
  const call = s.service ? (s.method ? `${s.service}.${s.method}` : s.service) : s.method;
  const parts = [s.component, call].filter(Boolean);
  return parts.length ? parts.join(' > ') : (s.operation ?? s.feature ?? 'Unknown');
}

export function duplicate(endpoint: string, ids: readonly string[], sources: readonly string[], windowMs: number, reused: number, mutation: boolean): DiagnosticDraft {
  const n = ids.length;
  const reuse = reused
    ? ` ${reused} of them re-executed the same HttpRequest object, which usually means one HttpClient observable was subscribed more than once.`
    : '';
  return mutation
    ? draft('NRT012', 'warning', 'inferred', 'Repeated mutation request', `${n} matching ${endpoint} executions within ${windowMs} ms. Request bodies are not compared, so these may be different operations.${reuse}`,
        ['Check for double submission (repeated clicks, repeated form submit handlers).', 'Disable the trigger while the request is pending.', 'Make the server operation idempotent where repeats are possible.'],
        ids, endpoint, { matchingExecutions: n, windowMs, sources })
    : draft('NRT001', 'warning', 'inferred', 'Possible duplicate requests', `${n} matching executions within ${windowMs} ms (same method, path and query values).${reuse}`,
        ['Check repeated subscriptions (several async pipes or subscribe calls on one observable).', 'Review component initialization and signal effects.', 'Consider sharing the result (shareReplay, a signal or a store).', 'Review whether caching is appropriate.'],
        ids, endpoint, { matchingExecutions: n, windowMs, sources });
}

export function storm(count: number, windowMs: number, top: string, topCount: number, ids: readonly string[], endpoint?: string, saturated = false): DiagnosticDraft {
  return draft('NRT002', 'warning', 'inferred', 'HTTP request storm',
    `${saturated ? 'At least ' : ''}${count} observed executions within ${windowMs} ms${endpoint ? ` for ${endpoint}` : ''}. Most frequent: ${top} (${topCount}). These are intercepted executions, not confirmed network requests.`,
    ['Possible cause: uncontrolled polling.', 'Possible cause: a signal effect or subscription that re-runs repeatedly.', 'Possible cause: multiple subscriptions or repeated component initialization.', 'Possible cause: a retry loop without backoff.'],
    ids, endpoint ?? top, { observedExecutions: count, windowMs, topEndpoint: top, topEndpointExecutions: topCount, countIsLowerBound: saturated });
}

export function slow(endpoint: string, id: string, ms: number, threshold: number, verySlow: boolean, status: number | undefined, source: string): DiagnosticDraft {
  return draft('NRT003', verySlow ? 'error' : 'warning', 'confirmed', verySlow ? 'Very slow request' : 'Slow request',
    `${endpoint} took ${ms} ms (threshold ${threshold} ms)${status ? `, status ${status}` : ''}. Source: ${source}. The time is measured at the interceptor and includes later interceptors, network latency and response processing, not only server time.`,
    ['Investigate server response latency.', 'Review pagination and payload size.', 'Review caching opportunities.', 'Compare with the browser network timings for this request.'],
    [id], endpoint, { durationMs: ms, thresholdMs: threshold, source });
}

export function cancelled(endpoint: string, id: string, ms: number, source: string, expected: boolean): DiagnosticDraft {
  return draft('NRT004', 'info', 'confirmed', 'Request cancelled',
    `${endpoint} was unsubscribed after ${ms} ms before it completed. Source: ${source}. ${expected ? 'Cancellation is expected for this request.' : 'The cause (switchMap, component destruction, manual unsubscribe) is not visible to the interceptor.'}`,
    expected ? [] : ['Cancellation is often intended (search, switchMap). Mark such requests with expect: [\'cancellation\'].', 'If unexpected, check component lifetimes and takeUntilDestroyed usage.'],
    [id], endpoint, { elapsedMs: ms, source, expected });
}

export function retry(endpoint: string, ids: readonly string[], lines: readonly string[], outcome: string, confidence: DiagnosticConfidence, excessive: boolean, expected: boolean): DiagnosticDraft {
  const how = confidence === 'confirmed' ? 'an explicit retry group' : confidence === 'inferred' ? 'the same HttpRequest object executing again after a failure' : 'a matching request soon after a failure (possible retry pattern)';
  return draft('NRT005', excessive && !expected ? 'warning' : outcome === 'Failed' && !expected ? 'warning' : 'info', confidence, 'Retry activity',
    `${lines.length} observed attempts of ${endpoint}, recognised by ${how}. Final outcome so far: ${outcome}.`,
    excessive ? ['Attempts exceed maxRetryAttempts: limit retries and add backoff.', 'Avoid retrying non-transient errors (4xx).'] : outcome === 'Failed' ? ['Check whether the failure is transient before retrying.'] : [],
    ids, endpoint, { attempts: lines, finalOutcome: outcome });
}

const STATUS_HINTS: Record<number, string> = {
  400: 'Review request parameters and payload format.',
  401: 'Check authentication state; the session or token may have expired.',
  403: 'Check the permissions of the current user for this resource.',
  404: 'Verify the endpoint URL and resource identifiers.',
  409: 'Check for conflicting concurrent updates or duplicate submissions.',
  422: 'Review request validation and server requirements.',
  429: 'The server is rate limiting: reduce request frequency or add backoff.',
  500: 'Inspect server logs for this request.',
  502: 'A gateway or proxy received an invalid upstream response: check upstream health.',
  503: 'The service is unavailable or overloaded: check service health.',
  504: 'A gateway timed out waiting upstream: check upstream latency.',
};

export function failed(endpoint: string, id: string, ms: number, error: SanitizedRequestError, source: string): DiagnosticDraft {
  const s = error.status;
  const details: Details = { durationMs: ms, source, kind: error.kind, ...(s !== undefined ? { status: s } : {}) };
  if (error.kind === 'transport' || error.kind === 'timeout') {
    return draft('NRT011', 'error', error.confidence, error.kind === 'timeout' ? 'Possible timeout' : 'Possible transport failure',
      `${endpoint} failed after ${ms} ms without an HTTP response (status 0). Possible causes include network loss, DNS failure, a request blocked by the browser (CORS, mixed content, an extension), an unavailable server or a timeout. The exact cause is not visible to JavaScript; status 0 does not prove a CORS problem.`,
      ['Check the browser Network tab and console for the blocked or failed request.', 'Verify the server is reachable from this origin.'],
      [id], endpoint, details);
  }
  if (error.kind === 'parse') {
    return draft('NRT014', 'error', error.confidence, 'Response parsing error',
      `${endpoint} returned status ${s ?? '?'} but the body could not be decoded as the requested responseType. The body is not captured.`,
      ['Check the response Content-Type and body format.', 'Use responseType: \'text\' if the endpoint does not return JSON.'],
      [id], endpoint, details);
  }
  const http = error.kind === 'http';
  return draft('NRT006', 'error', error.confidence, 'HTTP request failed',
    http ? `${endpoint} failed with HTTP ${s}${error.statusText ? ` ${error.statusText}` : ''} after ${ms} ms. Source: ${source}.` : `${endpoint} failed after ${ms} ms with ${error.name ?? 'an unknown error'} raised in the interceptor chain or backend. Source: ${source}.`,
    http ? [STATUS_HINTS[s!] ?? (s! >= 500 ? 'Inspect server logs for this request.' : 'Review the request against the server requirements.')] : ['Check other interceptors and operators in the request pipeline.'],
    [id], endpoint, details);
}

export function pending(endpoint: string, id: string, ms: number, source: string): DiagnosticDraft {
  return draft('NRT007', 'warning', 'confirmed', 'Long-running pending request',
    `${endpoint} has been pending for ${Math.round(ms)} ms. Source: ${source}. Long requests are not necessarily defects.`,
    ['If this is long polling, streaming, an upload or a report, mark it long-running (longRunningUrls or expect: [\'long-running\']).', 'Otherwise check the server and consider a timeout.'],
    [id], endpoint, { elapsedMs: Math.round(ms), source });
}

export function concurrency(active: number, threshold: number, ids: readonly string[], endpoints: readonly string[]): DiagnosticDraft {
  return draft('NRT008', 'warning', 'confirmed', 'Excessive request concurrency',
    `${active} executions are active at once (threshold ${threshold}). Browsers limit parallel connections per host, so later requests may queue.`,
    ['Batch or combine requests where possible.', 'Defer non-critical requests.', 'Check for fan-out in loops or repeated component instances.'],
    ids, undefined, { active, threshold, endpoints });
}

export function repeatedFailures(endpoint: string, ids: readonly string[], count: number): DiagnosticDraft {
  return draft('NRT009', 'error', 'confirmed', 'Repeated endpoint failures',
    `${endpoint} failed ${count} times in a row.`,
    ['Check the health of this endpoint.', 'Avoid retrying or polling a failing endpoint without backoff.'],
    ids, endpoint, { consecutiveFailures: count });
}

export function unattributed(endpoint: string, id: string): DiagnosticDraft {
  return draft('NRT010', 'info', 'confirmed', 'Unattributed request',
    `${endpoint} carries no attribution metadata (Source: Unknown).`,
    ['Add traceContext() or a request scope to the call so its component and service are known.'],
    [id], endpoint);
}

export function incomplete(endpoint: string, id: string, ms: number, destroyed: boolean): DiagnosticDraft {
  return draft('NRT013', destroyed ? 'info' : 'warning', 'confirmed', 'Incomplete request trace',
    destroyed
      ? `${endpoint} was still pending after ${ms} ms when the application or injector was destroyed.`
      : `${endpoint} completed after ${ms} ms without emitting an HttpResponse. An interceptor may have returned an empty observable.`,
    destroyed ? [] : ['Check interceptors that filter events or return EMPTY.'],
    [id], endpoint, { elapsedMs: ms, destroyed });
}

export function capacity(what: string, limit: number): DiagnosticDraft {
  return draft('NRT015', 'warning', 'confirmed', 'Diagnostic storage capacity exceeded',
    `${what} reached its limit of ${limit}. ${what === 'Active traces' ? 'Further executions are not traced until others finish' : 'Further entries are grouped as (other)'}; requests themselves are unaffected.`,
    ['Raise the limit, or exclude high-volume endpoints from tracing.'],
    [], undefined, { limit });
}
