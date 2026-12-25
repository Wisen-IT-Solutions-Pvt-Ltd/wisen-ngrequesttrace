import { Injectable, computed, inject, type Signal } from '@angular/core';
import type { Observable } from 'rxjs';
import { RequestTraceEngine, clock } from './engine';
import {
  TRACE_SCHEMA_VERSION,
  type DiagnosticFilter,
  type EndpointStatistics,
  type FinishedRequestTrace,
  type PendingRequestFilter,
  type PendingRequestTrace,
  type RequestDiagnostic,
  type RequestStatistics,
  type RequestTrace,
  type RequestTraceFilter,
  type RequestTraceSource,
  type RequestWaterfall,
  type SourceDimension,
  type SourceStatistics,
  type TraceExportOptions,
  type WaterfallEntry,
} from './models';

const RANK = { info: 0, warning: 1, error: 2 } as const;
const avg = (sum: number, n: number) => (n ? Math.round((sum / n) * 10) / 10 : undefined);
const freeze = <T>(a: T[]): readonly T[] => Object.freeze(a);
const last = <T>(a: T[], limit?: number) => (limit !== undefined && limit >= 0 ? a.slice(Math.max(0, a.length - limit)) : a);

function percentile(sorted: number[], q: number): number | undefined {
  if (!sorted.length) return undefined;
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
}

function label(s: RequestTraceSource | undefined, by: SourceDimension): string {
  if (!s) return 'Unknown';
  switch (by) {
    case 'component':
      return s.component ?? 'Unknown';
    case 'service':
      return s.service ?? 'Unknown';
    case 'feature':
      return s.feature ?? 'Unknown';
    case 'method': {
      const owner = s.service ?? s.component;
      return s.method ? (owner ? `${owner}.${s.method}` : s.method) : (owner ?? 'Unknown');
    }
    default:
      return s.service ?? s.component ?? s.feature ?? s.operation ?? 'Unknown';
  }
}

function matchTrace(t: RequestTrace, f: RequestTraceFilter): boolean {
  const s = t.source;
  const statuses = f.status === undefined ? undefined : typeof f.status === 'string' ? [f.status] : f.status;
  return (
    (!statuses || statuses.includes(t.status)) &&
    (!f.method || t.method === f.method.toUpperCase()) &&
    (!f.endpoint || t.endpoint === f.endpoint) &&
    (!f.urlIncludes || t.url.includes(f.urlIncludes)) &&
    (!f.component || s?.component === f.component) &&
    (!f.service || s?.service === f.service) &&
    (!f.feature || s?.feature === f.feature) &&
    (!f.correlationId || s?.correlationId === f.correlationId) &&
    (f.minDurationMs === undefined || (t.status === 'pending' ? t.elapsedMs : t.durationMs) >= f.minDurationMs) &&
    (f.since === undefined || t.startedAt >= f.since) &&
    (!f.code || t.diagnostics.some((d) => d.code === f.code)) &&
    (f.hasDiagnostics === undefined || t.diagnostics.length > 0 === f.hasDiagnostics)
  );
}

/**
 * Read-only access to traces, diagnostics and statistics of this application.
 * Signals recompute lazily, only when read after a change; returned arrays and
 * objects are frozen snapshots.
 */
@Injectable({ providedIn: 'root' })
export class RequestTraceService {
  private readonly e = inject(RequestTraceEngine);

  /** Whether new executions are traced. */
  readonly enabled: Signal<boolean> = this.e.enabledSig.asReadonly();
  /** Finished traces, oldest first, bounded by `historyLimit`. */
  readonly history: Signal<readonly FinishedRequestTrace[]> = computed(() => (this.e.ver(), freeze(this.e.history.toArray())));
  readonly latestTrace: Signal<FinishedRequestTrace | undefined> = computed(() => {
    const h = this.history();
    return h[h.length - 1];
  });
  /** Snapshots of active executions; `elapsedMs` is as of the last change. Use `getPendingRequests()` for current values. */
  readonly pendingRequests: Signal<readonly PendingRequestTrace[]> = computed(() => (this.e.ver(), this.getPendingRequests()));
  readonly activeRequestCount: Signal<number> = computed(() => (this.e.ver(), this.e.active.size));
  readonly diagnostics: Signal<readonly RequestDiagnostic[]> = computed(() => (this.e.ver(), freeze(this.e.diags.toArray())));
  readonly statistics: Signal<RequestStatistics> = computed(() => (this.e.ver(), this.getStatistics()));

  /** Every finished trace. Completes when the application is destroyed. */
  readonly traces$: Observable<FinishedRequestTrace> = this.e.traces$.asObservable();
  /** Every stored diagnostic (not those suppressed by the cooldown). */
  readonly diagnostics$: Observable<RequestDiagnostic> = this.e.diagnostics$.asObservable();

  /** A finished trace from the retained history, or a snapshot of an active one. */
  getTrace(id: string): RequestTrace | undefined {
    const live = this.e.active.get(id);
    return live ? this.e.snapshot(live) : this.e.byId.get(id);
  }

  /** Retained finished traces plus active ones, oldest first. */
  getTraces(filter: RequestTraceFilter = {}): readonly RequestTrace[] {
    const all: RequestTrace[] = [...this.e.history.toArray(), ...this.getPendingRequests()];
    return freeze(last(all.filter((t) => matchTrace(t, filter)), filter.limit));
  }

  /** Active executions with their current elapsed time (computed now, no timers). */
  getPendingRequests(filter: PendingRequestFilter = {}): readonly PendingRequestTrace[] {
    const out: PendingRequestTrace[] = [];
    for (const l of this.e.active.values()) {
      const t = this.e.snapshot(l);
      if (
        (filter.olderThanMs === undefined || t.elapsedMs >= filter.olderThanMs) &&
        (!filter.endpoint || t.endpoint === filter.endpoint) &&
        (!filter.component || t.source?.component === filter.component) &&
        (!filter.service || t.source?.service === filter.service)
      )
        out.push(t);
    }
    return freeze(out);
  }

  /** Raises NRT007 for executions pending past their threshold (also checked whenever a request starts). */
  analyzePending(): readonly PendingRequestTrace[] {
    this.e.scanPending();
    return this.getPendingRequests().filter((t) => t.diagnostics.some((d) => d.code === 'NRT007'));
  }

  getDiagnostics(filter: DiagnosticFilter = {}): readonly RequestDiagnostic[] {
    const codes = filter.code === undefined ? undefined : typeof filter.code === 'string' ? [filter.code] : filter.code;
    const out = this.e.diags
      .toArray()
      .filter(
        (d) =>
          (!codes || codes.includes(d.code)) &&
          (!filter.severity || RANK[d.severity] >= RANK[filter.severity]) &&
          (!filter.confidence || d.confidence === filter.confidence) &&
          (!filter.traceId || d.traceIds.includes(filter.traceId)) &&
          (filter.since === undefined || d.timestamp >= filter.since),
      );
    return freeze(last(out, filter.limit));
  }

  /** Session totals per endpoint, most frequent first. Bounded to 200 endpoints, the rest as `(other)`. */
  getEndpointStatistics(): readonly EndpointStatistics[] {
    const out: EndpointStatistics[] = [];
    for (const [endpoint, a] of this.e.endpoints) {
      const s: EndpointStatistics = { endpoint, count: a.count, success: a.success, errors: a.errors, cancelled: a.cancelled, consecutiveFailures: a.consec };
      out.push(a.n ? { ...s, averageDurationMs: avg(a.sum, a.n)!, maxDurationMs: a.max } : s);
    }
    return freeze(out.sort((a, b) => b.count - a.count));
  }

  /** Session totals per source label, grouped by the chosen dimension. `source` = service, else component, else feature. */
  getSourceStatistics(by: SourceDimension = 'source'): readonly SourceStatistics[] {
    const groups = new Map<string, { count: number; errors: number; cancelled: number; sum: number; n: number }>();
    for (const [key, a] of this.e.sources) {
      const name = key === '(other)' ? '(other)' : label(a.source, by);
      const g = groups.get(name) ?? { count: 0, errors: 0, cancelled: 0, sum: 0, n: 0 };
      g.count += a.count;
      g.errors += a.errors;
      g.cancelled += a.cancelled;
      g.sum += a.sum;
      g.n += a.n;
      groups.set(name, g);
    }
    const out: SourceStatistics[] = [];
    for (const [source, g] of groups) {
      const s: SourceStatistics = { source, count: g.count, errors: g.errors, cancelled: g.cancelled };
      out.push(g.n ? { ...s, averageDurationMs: avg(g.sum, g.n)! } : s);
    }
    return freeze(out.sort((a, b) => b.count - a.count));
  }

  getStatistics(): RequestStatistics {
    const e = this.e;
    const c = e.counts;
    const finished = c.success + c.failed + c.cancelled + c.incomplete;
    const sorted = e.history
      .toArray()
      .filter((t) => t.status === 'success' || t.status === 'error')
      .map((t) => t.durationMs)
      .sort((a, b) => a - b);
    const s: Record<string, number> = {
      since: e.since,
      total: c.total,
      success: c.success,
      failed: c.failed,
      cancelled: c.cancelled,
      incomplete: c.incomplete,
      pending: e.active.size,
      untraced: c.untraced,
      percentileSampleSize: sorted.length,
      errorRate: finished ? c.failed / finished : 0,
      cancellationRate: finished ? c.cancelled / finished : 0,
      duplicatePatterns: c.dup,
      storms: c.storms,
      retrySequences: c.retries,
      suppressedDiagnostics: c.suppressed,
      maxConcurrency: e.maxConcurrency,
      activeRequests: e.active.size,
    };
    if (e.dur.n) {
      s['averageDurationMs'] = avg(e.dur.sum, e.dur.n)!;
      s['minDurationMs'] = e.dur.min;
      s['maxDurationMs'] = e.dur.max;
      s['medianDurationMs'] = percentile(sorted, 0.5)!;
      s['p95DurationMs'] = percentile(sorted, 0.95)!;
      s['p99DurationMs'] = percentile(sorted, 0.99)!;
    }
    return Object.freeze(s) as unknown as RequestStatistics;
  }

  /** Timing data for the newest `limit` executions (default 100), JSON-compatible. */
  waterfall(filter: RequestTraceFilter = {}): RequestWaterfall {
    const traces = [...this.getTraces({ limit: 100, ...filter })].sort((a, b) => a.startedAt - b.startedAt);
    const origin = traces[0]?.startedAt ?? Date.now();
    const now = this.e.epoch(clock());
    const marks: [number, number, number][] = [];
    traces.forEach((t, i) => {
      marks.push([t.startedAt, 1, i], [t.status === 'pending' ? Infinity : t.endedAt, -1, i]);
    });
    marks.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const conc = new Array<number>(traces.length).fill(0);
    let cur = 0;
    let max = 0;
    for (const [, d, i] of marks) {
      cur += d;
      if (d > 0) conc[i] = cur;
      if (cur > max) max = cur;
    }
    const r = (n: number) => Math.round(n * 10) / 10;
    const entries = traces.map((t, i): WaterfallEntry => {
      const group = t.source?.correlationId ?? t.retryGroupId;
      const base = { id: t.id, endpoint: t.endpoint, status: t.status, startMs: r(t.startedAt - origin), concurrency: conc[i]!, ...(group ? { group } : {}) };
      return t.status === 'pending' ? base : { ...base, endMs: r(t.endedAt - origin), durationMs: t.durationMs };
    });
    const end = traces.reduce((m, t) => Math.max(m, t.status === 'pending' ? now : t.endedAt), origin);
    return Object.freeze({ origin, spanMs: r(end - origin), maxConcurrency: max, activeRequests: this.e.active.size, entries: freeze(entries) });
  }

  /** Sanitized JSON of the retained data. Nothing is sent anywhere. */
  exportJSON(options: TraceExportOptions = {}): string {
    const f = options.filter ?? {};
    const data: Record<string, unknown> = {
      schemaVersion: TRACE_SCHEMA_VERSION,
      library: 'wisen-ngrequesttrace',
      exportedAt: new Date().toISOString(),
      traces: this.getTraces({ status: ['success', 'error', 'cancelled', 'incomplete'], ...f }),
    };
    if (options.includePending !== false) data['pending'] = this.getTraces({ ...f, status: 'pending' });
    if (options.includeDiagnostics !== false) data['diagnostics'] = this.getDiagnostics();
    if (options.includeStatistics !== false) {
      data['statistics'] = this.getStatistics();
      data['endpoints'] = this.getEndpointStatistics();
      data['sources'] = this.getSourceStatistics();
    }
    return JSON.stringify(data, null, options.pretty ? 2 : undefined);
  }

  /** Prints endpoint and source tables to the console. */
  printSummary(): void {
    console.table(this.getEndpointStatistics().map((s) => ({ endpoint: s.endpoint, count: s.count, avgMs: s.averageDurationMs, errors: s.errors, cancelled: s.cancelled })));
    console.table(this.getSourceStatistics().map((s) => ({ source: s.source, requests: s.count, errors: s.errors })));
  }

  /** Clears retained traces and resets statistics and analysis windows. Active executions keep being traced. */
  clearHistory(): void {
    this.e.clearHistory();
  }

  /** Clears stored diagnostics and the warning cooldowns. */
  clearDiagnostics(): void {
    this.e.clearDiagnostics();
  }

  /** Resumes tracing of new executions. Returns false in production without `productionEnabled`, or on the server when disabled there. */
  enable(): boolean {
    return this.e.setEnabled(true);
  }

  /** Stops tracing new executions. Executions already in flight are still finalized. */
  disable(): void {
    this.e.setEnabled(false);
  }
}
