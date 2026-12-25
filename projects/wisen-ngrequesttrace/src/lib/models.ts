import type { HttpRequest } from '@angular/common/http';

/** Version of the exported trace, diagnostic and export schema. */
export const TRACE_SCHEMA_VERSION = 1;

/** Lifecycle of one observed HttpClient execution. */
export type RequestTraceStatus = 'pending' | 'success' | 'error' | 'cancelled' | 'incomplete';

export type DiagnosticSeverity = 'info' | 'warning' | 'error';

/**
 * How sure the library is: `confirmed` means it was observed directly, `inferred`
 * means a strong signal points to it, and `unknown` means it is a possible pattern.
 */
export type DiagnosticConfidence = 'confirmed' | 'inferred' | 'unknown';

export type RequestDiagnosticCode =
  | 'NRT001'
  | 'NRT002'
  | 'NRT003'
  | 'NRT004'
  | 'NRT005'
  | 'NRT006'
  | 'NRT007'
  | 'NRT008'
  | 'NRT009'
  | 'NRT010'
  | 'NRT011'
  | 'NRT012'
  | 'NRT013'
  | 'NRT014'
  | 'NRT015';

/**
 * Behaviour the developer expects from a request, so it is not reported as a
 * problem: `polling` and `duplicates` skip duplicate analysis, `long-running`
 * skips slow and pending warnings, `cancellation` marks cancellations as expected,
 * `retries` marks retry activity as expected.
 */
export type RequestTraceExpectation = 'polling' | 'duplicates' | 'long-running' | 'cancellation' | 'retries';

/** Explicit attribution metadata. Never inferred: only what the developer supplies. */
export interface RequestTraceSource {
  readonly component?: string;
  readonly service?: string;
  readonly method?: string;
  readonly operation?: string;
  readonly feature?: string;
  /** Safe endpoint template used for aggregation, for example `GET /api/customers/:id`. */
  readonly endpoint?: string;
  readonly correlationId?: string;
  /** Explicit retry-group identifier: executions sharing it after a failure are confirmed retries. */
  readonly retryGroup?: string;
  readonly tags?: readonly string[];
  readonly expect?: readonly RequestTraceExpectation[];
}

export interface RequestDiagnostic {
  readonly code: RequestDiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly confidence: DiagnosticConfidence;
  readonly title: string;
  readonly message: string;
  readonly suggestions: readonly string[];
  readonly traceIds: readonly string[];
  readonly timestamp: number;
  readonly endpoint?: string;
  readonly details?: Readonly<Record<string, string | number | boolean | readonly string[]>>;
}

/**
 * `http`: the server answered with an error status (confirmed).
 * `transport`: status 0, no HTTP response reached Angular (cause unknown).
 * `timeout`: a timeout was signalled. `parse`: a 2xx body could not be decoded.
 * `interceptor`: a non-HTTP error was thrown in the interceptor chain.
 */
export type RequestErrorKind = 'http' | 'transport' | 'timeout' | 'parse' | 'interceptor' | 'unknown';

export interface SanitizedRequestError {
  readonly kind: RequestErrorKind;
  readonly confidence: DiagnosticConfidence;
  readonly status?: number;
  readonly statusText?: string;
  readonly name?: string;
  /** Only with `privacy.includeErrorMessages`. */
  readonly message?: string;
  /** Only with `privacy.includeErrorStack`. */
  readonly stack?: string;
}

/** How a retry was recognised: explicit retry group, same HttpRequest object re-executed, or a similar request after a failure. */
export type RetryEvidence = 'explicit' | 'same-request' | 'similar';

interface RequestTraceBase {
  readonly schemaVersion: number;
  readonly id: string;
  readonly method: string;
  /** Sanitized request URL including query keys (values removed by default). */
  readonly url: string;
  /** Aggregation key: explicit `endpoint`/`operation` label, otherwise `METHOD /sanitized/path`. */
  readonly endpoint: string;
  readonly source?: RequestTraceSource;
  /** True when explicit attribution metadata was supplied. */
  readonly attributed: boolean;
  /** Epoch milliseconds, derived from a monotonic clock. */
  readonly startedAt: number;
  readonly responseStatus?: number;
  readonly responseUrl?: string;
  readonly redirected?: boolean;
  readonly uploadedBytes?: number;
  readonly downloadedBytes?: number;
  readonly totalBytes?: number;
  /**
   * A `Sent` event was observed downstream. Backends emit it; caches and synthetic
   * responses usually do not. It is a hint, not proof of network activity.
   */
  readonly sentEventObserved: boolean;
  readonly eventCount: number;
  /** 1 for a first execution; higher when this execution is a recognised retry or re-execution. */
  readonly attempt: number;
  readonly retryGroupId?: string;
  readonly retryEvidence?: RetryEvidence;
  /** Diagnostics raised while this execution was active that name it. */
  readonly diagnostics: readonly RequestDiagnostic[];
}

export interface PendingRequestTrace extends RequestTraceBase {
  readonly status: 'pending';
  /** Elapsed time when this snapshot was taken. */
  readonly elapsedMs: number;
}

export interface CompletedRequestTrace extends RequestTraceBase {
  readonly status: 'success' | 'cancelled' | 'incomplete';
  readonly endedAt: number;
  readonly durationMs: number;
}

export interface FailedRequestTrace extends RequestTraceBase {
  readonly status: 'error';
  readonly endedAt: number;
  readonly durationMs: number;
  readonly error: SanitizedRequestError;
}

/** One observed HttpClient execution. JSON-serializable, sanitized and frozen. */
export type RequestTrace = PendingRequestTrace | CompletedRequestTrace | FailedRequestTrace;
export type FinishedRequestTrace = CompletedRequestTrace | FailedRequestTrace;

export interface RequestTraceReporter {
  /** Called once for every finished trace. */
  report(trace: FinishedRequestTrace): void;
  /** Called for every stored diagnostic (not for those suppressed by the cooldown). */
  diagnostic?(diagnostic: RequestDiagnostic): void;
}

export interface RequestTraceFilter {
  readonly status?: RequestTraceStatus | readonly RequestTraceStatus[];
  readonly method?: string;
  readonly endpoint?: string;
  /** Substring of the sanitized URL. */
  readonly urlIncludes?: string;
  readonly component?: string;
  readonly service?: string;
  readonly feature?: string;
  readonly correlationId?: string;
  readonly minDurationMs?: number;
  /** Epoch milliseconds. */
  readonly since?: number;
  readonly code?: RequestDiagnosticCode;
  readonly hasDiagnostics?: boolean;
  /** Keep only the newest `limit` matches. */
  readonly limit?: number;
}

export interface PendingRequestFilter {
  readonly olderThanMs?: number;
  readonly endpoint?: string;
  readonly component?: string;
  readonly service?: string;
}

export interface DiagnosticFilter {
  readonly code?: RequestDiagnosticCode | readonly RequestDiagnosticCode[];
  /** Minimum severity. */
  readonly severity?: DiagnosticSeverity;
  readonly confidence?: DiagnosticConfidence;
  readonly traceId?: string;
  readonly since?: number;
  readonly limit?: number;
}

export interface RequestStatistics {
  /** Counters are session totals since start or the last `clearHistory()`. */
  readonly since: number;
  readonly total: number;
  readonly success: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly incomplete: number;
  readonly pending: number;
  /** Executions not traced because `maxActiveTraces` was reached. */
  readonly untraced: number;
  /** Over successful and failed executions (session). */
  readonly averageDurationMs?: number;
  readonly minDurationMs?: number;
  readonly maxDurationMs?: number;
  /** Percentiles over successful and failed executions in the retained history. */
  readonly medianDurationMs?: number;
  readonly p95DurationMs?: number;
  readonly p99DurationMs?: number;
  readonly percentileSampleSize: number;
  /** failed / finished, where finished = success + failed + cancelled + incomplete. */
  readonly errorRate: number;
  /** cancelled / finished. */
  readonly cancellationRate: number;
  readonly duplicatePatterns: number;
  readonly storms: number;
  readonly retrySequences: number;
  readonly suppressedDiagnostics: number;
  readonly maxConcurrency: number;
  readonly activeRequests: number;
}

export interface EndpointStatistics {
  readonly endpoint: string;
  readonly count: number;
  readonly success: number;
  readonly errors: number;
  readonly cancelled: number;
  readonly averageDurationMs?: number;
  readonly maxDurationMs?: number;
  readonly consecutiveFailures: number;
}

/** `source` = service, else component, else feature. `method` = `Service.method`. */
export type SourceDimension = 'source' | 'component' | 'service' | 'feature' | 'method';

export interface SourceStatistics {
  /** The label, or `Unknown` for unattributed executions. */
  readonly source: string;
  readonly count: number;
  readonly errors: number;
  readonly cancelled: number;
  readonly averageDurationMs?: number;
}

export interface TraceExportOptions {
  readonly includePending?: boolean;
  readonly includeDiagnostics?: boolean;
  readonly includeStatistics?: boolean;
  readonly filter?: RequestTraceFilter;
  readonly pretty?: boolean;
}

export interface WaterfallEntry {
  readonly id: string;
  readonly endpoint: string;
  readonly status: RequestTraceStatus;
  /** Milliseconds after the earliest included execution. */
  readonly startMs: number;
  /** Absent while pending. */
  readonly endMs?: number;
  readonly durationMs?: number;
  /** Executions active when this one started (including itself). */
  readonly concurrency: number;
  /** `correlationId` or retry group. Relations exist only when explicitly supplied. */
  readonly group?: string;
}

export interface RequestWaterfall {
  readonly origin: number;
  readonly spanMs: number;
  readonly maxConcurrency: number;
  readonly activeRequests: number;
  readonly entries: readonly WaterfallEntry[];
}

/** Input handed to a custom `fingerprint` function. */
export type FingerprintRequest = HttpRequest<unknown>;
