import { describe, expect, it, vi } from 'vitest';
import { traceContext } from 'wisen-ngrequesttrace';
import { codes, mockClock, setup } from '../helpers';

describe('duplicate detection', () => {
  it('reports matching GET requests within the window with their sources (NRT001)', () => {
    mockClock();
    const { http, ctrl, diags, traces, trace } = setup({ duplicateThreshold: 3 });
    for (const c of ['CustomerListComponent', 'CustomerDashboardComponent', 'CustomerSummaryComponent', 'CustomerListComponent']) {
      http.get('/api/customers', { context: traceContext({ component: c }) }).subscribe();
    }
    ctrl.match('/api/customers').forEach((r) => r.flush([]));
    expect(codes(diags)).toEqual(['NRT001']);
    expect(diags[0]).toMatchObject({ severity: 'warning', confidence: 'inferred', endpoint: 'GET /api/customers', title: 'Possible duplicate requests' });
    expect(diags[0]!.details).toMatchObject({ matchingExecutions: 3, windowMs: 500, sources: ['CustomerListComponent', 'CustomerDashboardComponent', 'CustomerSummaryComponent'] });
    // The 4th match is within the cooldown: attached to its trace, not stored twice.
    expect(traces[3]!.diagnostics.map((d) => d.details?.['matchingExecutions'])).toEqual([4]);
    expect(trace.statistics().duplicatePatterns).toBe(1);
    expect(trace.statistics().suppressedDiagnostics).toBe(1);
  });

  it('does not match different methods, endpoints or query values', () => {
    mockClock();
    const { http, ctrl, diags } = setup();
    http.get('/api/a').subscribe();
    http.head('/api/a').subscribe();
    http.get('/api/b').subscribe();
    http.get('/api/c', { params: { page: 1 } }).subscribe();
    http.get('/api/c', { params: { page: 2 } }).subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(diags).toEqual([]);
  });

  it('matches equal query values regardless of order', () => {
    mockClock();
    const { http, ctrl, diags } = setup();
    http.get('/api/c?page=1&size=10').subscribe();
    http.get('/api/c?size=10&page=1').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(codes(diags)).toEqual(['NRT001']);
  });

  it('treats requests that differ only in a sensitive value as the same request, without keeping the value', () => {
    mockClock();
    const { http, ctrl, diags, traces } = setup();
    http.get('/api/me?access_token=aaa').subscribe();
    http.get('/api/me?access_token=bbb').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(codes(diags)).toEqual(['NRT001']);
    expect(JSON.stringify([traces, diags])).not.toMatch(/aaa|bbb/);
  });

  it('detects concurrent matching requests and reports re-executed request objects', () => {
    mockClock();
    const { http, ctrl, diags } = setup();
    const obs = http.get('/api/customers');
    obs.subscribe();
    obs.subscribe();
    ctrl.match('/api/customers').forEach((r) => r.flush([]));
    expect(diags[0]!.message).toContain('1 of them re-executed the same HttpRequest object');
  });

  it('forgets executions outside the window', () => {
    const clock = mockClock();
    const { http, ctrl, diags } = setup({ duplicateWindowMs: 500 });
    http.get('/api/a').subscribe();
    clock.advance(501);
    http.get('/api/a').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(diags).toEqual([]);
  });

  it('respects polling and duplicate expectations (no false positives)', () => {
    mockClock();
    const { http, ctrl, diags } = setup();
    for (let i = 0; i < 3; i++) http.get('/api/notifications', { context: traceContext({ expect: ['polling'] }) }).subscribe();
    for (let i = 0; i < 3; i++) http.get('/api/ping', { context: traceContext({ expect: ['duplicates'] }) }).subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(diags).toEqual([]);
  });

  it('analyses mutations only when enabled (NRT012), without reading bodies', () => {
    mockClock();
    const first = setup();
    first.http.post('/api/orders', { a: 1 }).subscribe();
    first.http.post('/api/orders', { a: 2 }).subscribe();
    first.ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(first.diags).toEqual([]);
  });

  it('reports repeated mutations when analyzeMutations is on', () => {
    mockClock();
    const { http, ctrl, diags } = setup({ analyzeMutations: true });
    http.post('/api/orders', { a: 1 }).subscribe();
    http.post('/api/orders', { a: 2 }).subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(diags[0]).toMatchObject({ code: 'NRT012', title: 'Repeated mutation request' });
    expect(diags[0]!.message).toContain('Request bodies are not compared');
  });

  it('supports a custom fingerprint, null to skip, and isolates failures', () => {
    mockClock();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { http, ctrl, diags } = setup({
      console: { level: 'error' },
      fingerprint: (r) => {
        if (r.url.includes('boom')) throw new Error('bug');
        return r.url.includes('skip') ? null : r.url.split('/')[2]!;
      },
    });
    http.get('/api/x/1').subscribe();
    http.get('/api/x/2').subscribe();
    http.get('/skip').subscribe();
    http.get('/skip').subscribe();
    http.get('/boom').subscribe();
    http.get('/boom').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(codes(diags)).toEqual(['NRT001']);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('fingerprint function threw'))).toBe(true);
  });

  it('can be switched off', () => {
    mockClock();
    const { http, ctrl, diags } = setup({ detectDuplicates: false, detectRetries: false });
    http.get('/api/a').subscribe();
    http.get('/api/a').subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(diags).toEqual([]);
  });
});
