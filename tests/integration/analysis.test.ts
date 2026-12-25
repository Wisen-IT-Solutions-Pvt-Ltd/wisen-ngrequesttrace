import { describe, expect, it, vi } from 'vitest';
import { formatWaterfall, traceContext } from 'wisen-ngrequesttrace';
import { codes, mockClock, setup } from '../helpers';

describe('request storms (NRT002)', () => {
  it('reports excessive activity once per cooldown, naming the most frequent endpoint', () => {
    mockClock();
    const { http, ctrl, diags, trace } = setup({ detectDuplicates: false, stormDetection: { threshold: 5, windowMs: 1000 } });
    for (let i = 0; i < 8; i++) http.get('/api/notifications').subscribe();
    http.get('/api/other').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    const storms = diags.filter((d) => d.code === 'NRT002');
    expect(storms).toHaveLength(1);
    expect(storms[0]!.details).toMatchObject({ observedExecutions: 5, windowMs: 1000, topEndpoint: 'GET /api/notifications', topEndpointExecutions: 5 });
    expect(storms[0]!.message).toContain('not confirmed network requests');
    expect(storms[0]!.suggestions.every((s) => s.startsWith('Possible cause'))).toBe(true);
    expect(trace.statistics().storms).toBe(1);
  });

  it('reports the count as a lower bound once the bounded window is full', () => {
    mockClock();
    const { http, ctrl, diags } = setup({ detectDuplicates: false, stormDetection: { threshold: 2, windowMs: 1000 }, diagnosticCooldownMs: 0 });
    for (let i = 0; i < 70; i++) http.get('/api/n').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    const last = diags.filter((d) => d.code === 'NRT002').at(-1)!;
    expect(last.details).toMatchObject({ observedExecutions: 64, countIsLowerBound: true });
    expect(last.message.startsWith('At least 64')).toBe(true);
  });

  it('uses a sliding window', () => {
    const clock = mockClock();
    const { http, ctrl, diags } = setup({ detectDuplicates: false, stormDetection: { threshold: 3, windowMs: 100 } });
    for (let i = 0; i < 6; i++) {
      http.get('/api/a').subscribe();
      clock.advance(60);
    }
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(diags).toEqual([]);
  });

  it('supports excluded endpoints and endpoint-specific thresholds', () => {
    mockClock();
    const { http, ctrl, diags } = setup({
      detectDuplicates: false,
      stormDetection: { threshold: 100, exclude: ['/api/heartbeat'], endpoints: [{ pattern: '/api/search', threshold: 3 }, { pattern: 'x', threshold: 0 }] },
    });
    for (let i = 0; i < 5; i++) http.get('/api/heartbeat').subscribe();
    for (let i = 0; i < 3; i++) http.get('/api/search').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(diags.map((d) => [d.code, d.endpoint])).toEqual([['NRT002', 'GET /api/search']]);
  });

  it('can be switched off', () => {
    mockClock();
    const { http, ctrl, diags } = setup({ detectDuplicates: false, stormDetection: false });
    for (let i = 0; i < 30; i++) http.get('/api/a').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(codes(diags)).not.toContain('NRT002');
  });
});

describe('slow requests (NRT003)', () => {
  it('reports slow and very slow requests, with a source and the measurement caveat', () => {
    const clock = mockClock();
    const { http, ctrl, diags } = setup({ slowRequestThreshold: 1000, verySlowRequestThreshold: 5000, diagnosticCooldownMs: 0 });
    http.get('/api/customers', { context: traceContext({ service: 'CustomerService', method: 'getCustomers' }) }).subscribe();
    clock.advance(1200);
    ctrl.expectOne('/api/customers').flush([]);
    http.get('/api/customers').subscribe();
    clock.advance(6000);
    ctrl.expectOne('/api/customers').flush([]);
    expect(diags.map((d) => [d.code, d.severity, d.title])).toEqual([
      ['NRT003', 'warning', 'Slow request'],
      ['NRT003', 'error', 'Very slow request'],
    ]);
    expect(diags[0]!.message).toContain('Source: CustomerService.getCustomers');
    expect(diags[0]!.message).toContain('not only server time');
    expect(diags[1]!.details).toMatchObject({ durationMs: 6000, thresholdMs: 5000 });
  });

  it('applies endpoint thresholds (first match), long-running exclusions, and skips cancelled requests', () => {
    const clock = mockClock();
    const { http, ctrl, diags } = setup({
      endpointThresholds: [{ pattern: '/api/reports', slowThreshold: 5000 }, { pattern: /\/api\/customers/, slowThreshold: 500 }],
      longRunningUrls: ['/api/export'],
    });
    http.get('/api/reports').subscribe();
    http.get('/api/customers').subscribe();
    http.get('/api/export').subscribe();
    http.get('/api/stream', { context: traceContext({ expect: ['long-running'] }) }).subscribe();
    const cancelled = http.get('/api/cancel').subscribe();
    clock.advance(2842);
    cancelled.unsubscribe();
    ctrl.match(() => true).forEach((r) => !r.cancelled && r.flush({}));
    expect(diags.filter((d) => d.code === 'NRT003').map((d) => [d.endpoint, d.details?.['thresholdMs']])).toEqual([['GET /api/customers', 500]]);
  });
});

describe('pending requests (NRT007) and concurrency (NRT008)', () => {
  it('queries pending requests on demand and flags long ones once', () => {
    const clock = mockClock();
    const { http, ctrl, trace, diags } = setup({ pendingThreshold: 5000, longRunningUrls: ['/api/poll'] });
    http.get('/api/report', { context: traceContext({ service: 'ReportService', method: 'generateReport' }) }).subscribe();
    http.get('/api/poll').subscribe();
    clock.advance(12_000);
    expect(trace.getPendingRequests({ olderThanMs: 5000 }).map((t) => [t.endpoint, t.elapsedMs])).toEqual([
      ['GET /api/report', 12_000],
      ['GET /api/poll', 12_000],
    ]);
    expect(trace.getPendingRequests({ service: 'ReportService' })).toHaveLength(1);
    expect(trace.getPendingRequests({ endpoint: 'GET /api/poll', component: 'X' })).toHaveLength(0);
    expect(diags).toEqual([]);
    expect(trace.analyzePending().map((t) => t.endpoint)).toEqual(['GET /api/report']);
    trace.analyzePending();
    expect(diags.map((d) => d.code)).toEqual(['NRT007']);
    expect(diags[0]!.message).toContain('not necessarily defects');
    expect(trace.getTrace(diags[0]!.traceIds[0]!)).toMatchObject({ status: 'pending', elapsedMs: 12_000 });
    ctrl.match(() => true).forEach((r) => r.flush({}));
  });

  it('also checks pending requests whenever a new request starts (no timers)', () => {
    const clock = mockClock();
    const { http, ctrl, diags } = setup({ pendingThreshold: 1000 });
    http.get('/api/a').subscribe();
    clock.advance(1500);
    http.get('/api/b').subscribe();
    expect(codes(diags)).toEqual(['NRT007']);
    ctrl.match(() => true).forEach((r) => r.flush({}));
  });

  it('reports excessive concurrency and tracks the maximum', () => {
    mockClock();
    const { http, ctrl, diags, trace } = setup({ maxConcurrencyThreshold: 2, detectDuplicates: false });
    for (const p of ['a', 'b', 'c', 'd']) http.get(`/api/${p}`).subscribe();
    expect(codes(diags)).toEqual(['NRT008']);
    expect(diags[0]!.details).toMatchObject({ active: 3, threshold: 2 });
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(trace.statistics().maxConcurrency).toBe(4);
    expect(trace.activeRequestCount()).toBe(0);
  });
});

describe('statistics', () => {
  it('computes session totals, rates and duration percentiles with defined denominators', () => {
    const clock = mockClock();
    const { http, ctrl, trace } = setup({ detectDuplicates: false, detectRetries: false });
    const durations = [100, 200, 300, 400];
    for (const ms of durations) {
      http.get('/api/customers', { context: traceContext({ service: 'CustomerService', component: 'List' }) }).subscribe();
      clock.advance(ms);
      ctrl.expectOne('/api/customers').flush([]);
    }
    http.get('/api/products', { context: traceContext({ service: 'ProductService', method: 'list' }) }).subscribe({ error: () => undefined });
    clock.advance(1000);
    ctrl.expectOne('/api/products').flush(null, { status: 500, statusText: 'E' });
    http.get('/api/x').subscribe().unsubscribe();
    http.get('/api/pending').subscribe();

    const s = trace.statistics();
    expect(s).toMatchObject({
      total: 7,
      success: 4,
      failed: 1,
      cancelled: 1,
      incomplete: 0,
      pending: 1,
      activeRequests: 1,
      averageDurationMs: 400,
      minDurationMs: 100,
      maxDurationMs: 1000,
      medianDurationMs: 300,
      p95DurationMs: 1000,
      p99DurationMs: 1000,
      percentileSampleSize: 5,
    });
    expect(s.errorRate).toBeCloseTo(1 / 6);
    expect(s.cancellationRate).toBeCloseTo(1 / 6);

    expect(trace.getEndpointStatistics()).toEqual([
      { endpoint: 'GET /api/customers', count: 4, success: 4, errors: 0, cancelled: 0, consecutiveFailures: 0, averageDurationMs: 250, maxDurationMs: 400 },
      { endpoint: 'GET /api/products', count: 1, success: 0, errors: 1, cancelled: 0, consecutiveFailures: 1, averageDurationMs: 1000, maxDurationMs: 1000 },
      { endpoint: 'GET /api/x', count: 1, success: 0, errors: 0, cancelled: 1, consecutiveFailures: 0 },
    ]);
    expect(trace.getSourceStatistics().map((x) => [x.source, x.count])).toEqual([
      ['CustomerService', 4],
      ['ProductService', 1],
      ['Unknown', 1],
    ]);
    expect(trace.getSourceStatistics('component').map((x) => x.source)).toEqual(['List', 'Unknown']);
    expect(trace.getSourceStatistics('method').map((x) => x.source)).toEqual(['CustomerService', 'ProductService.list', 'Unknown']);
    expect(trace.getSourceStatistics('feature')[0]!.source).toBe('Unknown');
    expect(trace.getSourceStatistics('service')[0]).toMatchObject({ source: 'CustomerService', averageDurationMs: 250 });
    ctrl.expectOne('/api/pending').flush({});
  });

  it('has empty statistics before any request', () => {
    const { trace } = setup();
    expect(trace.statistics()).toMatchObject({ total: 0, errorRate: 0, cancellationRate: 0, percentileSampleSize: 0 });
    expect(trace.statistics().averageDurationMs).toBeUndefined();
    expect(trace.latestTrace()).toBeUndefined();
  });

  it('repeated endpoint failures raise NRT009; a success resets the streak', () => {
    mockClock();
    const { http, ctrl, diags, trace } = setup({ repeatedFailureThreshold: 2, detectDuplicates: false, detectRetries: false });
    const fail = () => {
      http.get('/api/f').subscribe({ error: () => undefined });
      ctrl.expectOne('/api/f').flush(null, { status: 500, statusText: 'E' });
    };
    fail();
    http.get('/api/f').subscribe();
    ctrl.expectOne('/api/f').flush({});
    fail();
    expect(codes(diags)).not.toContain('NRT009');
    fail();
    expect(codes(diags)).toContain('NRT009');
    expect(trace.getEndpointStatistics()[0]!.consecutiveFailures).toBe(2);
  });
});

describe('waterfall, export and queries', () => {
  it('builds a JSON-compatible waterfall with concurrency and explicit groups only', () => {
    const clock = mockClock();
    const { http, ctrl, trace } = setup({ detectDuplicates: false });
    http.get('/api/config', { context: traceContext({ correlationId: 'boot' }) }).subscribe();
    clock.advance(20);
    http.get('/api/customers').subscribe();
    clock.advance(100);
    ctrl.expectOne('/api/config').flush({});
    clock.advance(5);
    http.get('/api/permissions').subscribe();
    clock.advance(75);
    ctrl.expectOne('/api/permissions').flush({});
    const w = trace.waterfall();
    expect(w.entries.map((e) => [e.endpoint, e.startMs, e.endMs, e.concurrency, e.group])).toEqual([
      ['GET /api/config', 0, 120, 1, 'boot'],
      ['GET /api/customers', 20, undefined, 2, undefined],
      ['GET /api/permissions', 125, 200, 2, undefined],
    ]);
    expect(w).toMatchObject({ maxConcurrency: 2, activeRequests: 1, spanMs: 200 });
    expect(JSON.parse(JSON.stringify(w))).toEqual(w);
    const text = formatWaterfall(w, 20);
    expect(text.split('\n')).toHaveLength(3);
    expect(text).toContain('GET /api/config');
    expect(text).toContain('pending');
    ctrl.expectOne('/api/customers').flush({});
    expect(formatWaterfall(trace.waterfall({ urlIncludes: 'zzz' }))).toBe('');
  });

  it('exports sanitized JSON only', () => {
    mockClock();
    const { http, ctrl, trace } = setup();
    http.get('/api/login?password=hunter2&user=bob').subscribe();
    ctrl.expectOne((r) => r.url.startsWith('/api/login')).flush({ token: 'server-token' });
    http.get('/api/open').subscribe();
    const json = trace.exportJSON({ pretty: true });
    expect(json).not.toMatch(/hunter2|bob|server-token/);
    const data = JSON.parse(json) as Record<string, unknown[]>;
    expect(data).toMatchObject({ schemaVersion: 1, library: 'wisen-ngrequesttrace' });
    expect(data['traces']).toHaveLength(1);
    expect(data['pending']).toHaveLength(1);
    expect(Object.keys(data)).toEqual(['schemaVersion', 'library', 'exportedAt', 'traces', 'pending', 'diagnostics', 'statistics', 'endpoints', 'sources']);
    const slim = JSON.parse(trace.exportJSON({ includePending: false, includeDiagnostics: false, includeStatistics: false })) as object;
    expect(Object.keys(slim)).toEqual(['schemaVersion', 'library', 'exportedAt', 'traces']);
    ctrl.expectOne('/api/open').flush({});
  });

  it('filters traces and diagnostics', () => {
    const clock = mockClock();
    const { http, ctrl, trace } = setup({ slowRequestThreshold: 100 });
    http.get('/api/a', { context: traceContext({ component: 'A', service: 'S', feature: 'F', correlationId: 'c1' }) }).subscribe();
    clock.advance(150);
    ctrl.expectOne('/api/a').flush({});
    http.post('/api/b', {}).subscribe({ error: () => undefined });
    ctrl.expectOne('/api/b').flush(null, { status: 400, statusText: 'Bad' });
    const all = trace.getTraces();
    expect(all).toHaveLength(2);
    expect(trace.getTraces({ status: 'error' }).map((t) => t.url)).toEqual(['/api/b']);
    expect(trace.getTraces({ method: 'post' })).toHaveLength(1);
    expect(trace.getTraces({ component: 'A', service: 'S', feature: 'F', correlationId: 'c1', endpoint: 'GET /api/a', urlIncludes: '/a' })).toHaveLength(1);
    expect(trace.getTraces({ minDurationMs: 100, since: 0, code: 'NRT003', hasDiagnostics: true })).toHaveLength(1);
    expect(trace.getTraces({ hasDiagnostics: false })).toHaveLength(0);
    expect(trace.getTraces({ limit: 1 }).map((t) => t.url)).toEqual(['/api/b']);
    expect(trace.getDiagnostics().map((d) => d.code)).toEqual(['NRT003', 'NRT006']);
    expect(trace.getDiagnostics({ severity: 'error' }).map((d) => d.code)).toEqual(['NRT006']);
    expect(trace.getDiagnostics({ code: ['NRT003'], confidence: 'confirmed', traceId: all[0]!.id, since: 0, limit: 5 })).toHaveLength(1);
    expect(trace.getTrace(all[1]!.id)).toBe(all[1]);
    expect(trace.getTrace('nope')).toBeUndefined();
    expect(Object.isFrozen(trace.getTraces())).toBe(true);
  });

  it('clears history and diagnostics independently', () => {
    mockClock();
    const { http, ctrl, trace } = setup();
    http.get('/api/a').subscribe({ error: () => undefined });
    ctrl.expectOne('/api/a').flush(null, { status: 500, statusText: 'E' });
    trace.clearHistory();
    expect(trace.history()).toEqual([]);
    expect(trace.statistics().total).toBe(0);
    expect(trace.getEndpointStatistics()).toEqual([]);
    expect(trace.diagnostics()).toHaveLength(1);
    trace.clearDiagnostics();
    expect(trace.diagnostics()).toEqual([]);
  });
});

describe('filtering', () => {
  it('applies include, exclude, method and predicate filters in the documented order', () => {
    const { http, ctrl, traces } = setup({
      includeUrls: ['/api/'],
      excludeUrls: ['/api/health', /heartbeat/],
      excludeMethods: ['options'],
      filter: (req, source) => source?.feature !== 'Hidden' && !req.url.includes('private'),
    });
    http.get('/api/customers').subscribe();
    http.get('/assets/i18n.json').subscribe();
    http.get('/api/health').subscribe();
    http.get('/api/heartbeat').subscribe();
    http.options('/api/customers').subscribe();
    http.get('/api/private').subscribe();
    http.get('/api/feature', { context: traceContext({ feature: 'Hidden' }) }).subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(traces.map((t) => `${t.method} ${t.url}`)).toEqual(['GET /api/customers']);
  });

  it('isolates a throwing predicate: the request is not traced but succeeds', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { http, ctrl, traces } = setup({
      console: { level: 'error' },
      filter: () => {
        throw new Error('bug');
      },
    });
    let v: unknown;
    http.get('/api/a').subscribe((x) => (v = x));
    ctrl.expectOne('/api/a').flush({ ok: 1 });
    expect(v).toEqual({ ok: 1 });
    expect(traces).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('limits and enablement', () => {
  it('keeps history bounded and evicts the oldest trace', () => {
    const { http, ctrl, trace } = setup({ historyLimit: 3, detectDuplicates: false });
    for (const p of ['a', 'b', 'c', 'd', 'e']) {
      http.get(`/api/${p}`).subscribe();
      ctrl.expectOne(`/api/${p}`).flush({});
    }
    expect(trace.history().map((t) => t.url)).toEqual(['/api/c', '/api/d', '/api/e']);
    expect(trace.statistics().total).toBe(5);
  });

  it('keeps the diagnostic history bounded', () => {
    const { http, ctrl, trace } = setup({ diagnosticLimit: 2, diagnosticCooldownMs: 0 });
    for (let i = 0; i < 4; i++) {
      http.get('/api/a').subscribe({ error: () => undefined });
      ctrl.expectOne('/api/a').flush(null, { status: 404, statusText: 'NF' });
    }
    expect(trace.diagnostics()).toHaveLength(2);
  });

  it('stops tracing at maxActiveTraces and reports NRT015, without affecting requests', () => {
    const { http, ctrl, trace, diags } = setup({ maxActiveTraces: 2, detectDuplicates: false });
    for (const p of ['a', 'b', 'c']) http.get(`/api/${p}`).subscribe();
    expect(codes(diags)).toEqual(['NRT015']);
    expect(trace.activeRequestCount()).toBe(2);
    expect(ctrl.match(() => true)).toHaveLength(3);
    expect(trace.statistics().untraced).toBe(1);
  });

  it('enables and disables repeatedly; in-flight executions still finish', () => {
    const { http, ctrl, trace, traces } = setup();
    http.get('/api/a').subscribe();
    trace.disable();
    expect(trace.enabled()).toBe(false);
    http.get('/api/b').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(traces.map((t) => t.url)).toEqual(['/api/a']);
    expect(trace.enable()).toBe(true);
    trace.disable();
    expect(trace.enable()).toBe(true);
    http.get('/api/c').subscribe();
    ctrl.expectOne('/api/c').flush({});
    expect(traces).toHaveLength(2);
  });

  it('starts disabled with enabled: false', () => {
    const { http, ctrl, trace, traces } = setup({ enabled: false });
    expect(trace.enabled()).toBe(false);
    http.get('/api/a').subscribe();
    ctrl.expectOne('/api/a').flush({});
    expect(traces).toEqual([]);
  });

  it('warns once about invalid configuration and uses safe defaults', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { trace } = setup({ console: true, historyLimit: -1, slowRequestThreshold: Number.NaN, maxActiveTraces: 1e9 });
    expect(trace.enabled()).toBe(true);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([
      '[RequestTrace] Configuration: slowRequestThreshold must be a number >= 1; using 1000.',
      '[RequestTrace] Configuration: historyLimit must be a number >= 1; using 100.',
      '[RequestTrace] Configuration: maxActiveTraces is capped at 10000.',
    ]);
  });
});
