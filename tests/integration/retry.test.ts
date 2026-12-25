import { type HttpInterceptorFn } from '@angular/common/http';
import { retry } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { traceContext } from 'wisen-ngrequesttrace';
import { codes, mockClock, setup } from '../helpers';

describe('retry analysis', () => {
  it('recognises a caller-level retry: same HttpRequest object re-executed after failure (inferred)', () => {
    mockClock();
    const { http, ctrl, traces, diags, trace } = setup();
    let value: unknown;
    http.get('/api/products').pipe(retry(2)).subscribe((v) => (value = v));
    ctrl.expectOne('/api/products').flush(null, { status: 503, statusText: 'Unavailable' });
    ctrl.expectOne('/api/products').flush(null, { status: 503, statusText: 'Unavailable' });
    ctrl.expectOne('/api/products').flush(['p']);
    expect(value).toEqual(['p']);
    expect(traces.map((t) => [t.status, t.attempt, t.retryEvidence])).toEqual([
      ['error', 1, undefined],
      ['error', 2, 'same-request'],
      ['success', 3, 'same-request'],
    ]);
    expect(traces[2]!.retryGroupId).toBe(traces[0]!.id);
    const retries = diags.filter((d) => d.code === 'NRT005');
    expect(retries).toHaveLength(2);
    expect(retries[1]).toMatchObject({ confidence: 'inferred', severity: 'info' });
    expect(retries[1]!.details?.['attempts']).toEqual(['Attempt 1: 503 — 0 ms', 'Attempt 2: 503 — 0 ms', 'Attempt 3: success — 0 ms']);
    expect(retries[1]!.details?.['finalOutcome']).toBe('Success');
    expect(codes(diags)).not.toContain('NRT001');
    expect(trace.statistics().retrySequences).toBe(1);
  });

  it('reports an exhausted retry sequence and repeated failures', () => {
    mockClock();
    const { http, ctrl, diags } = setup();
    http.get('/api/p').pipe(retry(2)).subscribe({ error: () => undefined });
    for (let i = 0; i < 3; i++) ctrl.expectOne('/api/p').flush(null, { status: 500, statusText: 'E' });
    const last = diags.filter((d) => d.code === 'NRT005').at(-1)!;
    expect(last).toMatchObject({ severity: 'warning', details: { finalOutcome: 'Failed' } });
    expect(codes(diags)).toContain('NRT009');
  });

  it('confirms retries carrying an explicit retry group', () => {
    mockClock();
    const { http, ctrl, traces, diags } = setup();
    http.get('/api/p', { context: traceContext({ retryGroup: 'load-products' }) }).pipe(retry(1)).subscribe();
    ctrl.expectOne('/api/p').flush(null, { status: 503, statusText: 'U' });
    ctrl.expectOne('/api/p').flush([]);
    expect(traces[1]).toMatchObject({ attempt: 2, retryEvidence: 'explicit', retryGroupId: 'load-products' });
    expect(diags.find((d) => d.code === 'NRT005')).toMatchObject({ confidence: 'confirmed' });
  });

  it('flags attempts beyond maxRetryAttempts as excessive', () => {
    mockClock();
    const { http, ctrl, diags } = setup({ maxRetryAttempts: 2 });
    http.get('/api/p').pipe(retry(3)).subscribe();
    for (let i = 0; i < 3; i++) ctrl.expectOne('/api/p').flush(null, { status: 503, statusText: 'U' });
    ctrl.expectOne('/api/p').flush([]);
    const last = diags.filter((d) => d.code === 'NRT005').at(-1)!;
    expect(last.severity).toBe('warning');
    expect(last.suggestions[0]).toContain('exceed maxRetryAttempts');
  });

  it('sees each attempt of a retry in an interceptor registered before it (upstream)', () => {
    mockClock();
    const retrying: HttpInterceptorFn = (req, next) => next(req).pipe(retry(1));
    const { http, ctrl, traces } = setup({}, { before: [retrying] });
    http.get('/api/p').subscribe();
    ctrl.expectOne('/api/p').flush(null, { status: 503, statusText: 'U' });
    ctrl.expectOne('/api/p').flush([]);
    expect(traces.map((t) => [t.status, t.attempt, t.retryEvidence])).toEqual([
      ['error', 1, undefined],
      ['success', 2, 'same-request'],
    ]);
  });

  it('sees only the final outcome of a retry in an interceptor registered after it (downstream)', () => {
    mockClock();
    const retrying: HttpInterceptorFn = (req, next) => next(req).pipe(retry(1));
    const { http, ctrl, traces } = setup({}, { after: [retrying] });
    http.get('/api/p').subscribe();
    ctrl.expectOne('/api/p').flush(null, { status: 503, statusText: 'U' });
    ctrl.expectOne('/api/p').flush([]);
    expect(traces.map((t) => [t.status, t.attempt])).toEqual([['success', 1]]);
  });

  it('reports a possible retry (unknown confidence) when an outer interceptor clones the request', () => {
    mockClock();
    const cloning: HttpInterceptorFn = (req, next) => next(req.clone({ setHeaders: { 'X-Attempt': 'n' } }));
    const { http, ctrl, traces, diags } = setup({}, { before: [cloning] });
    http.get('/api/p').pipe(retry(1)).subscribe();
    ctrl.expectOne('/api/p').flush(null, { status: 503, statusText: 'U' });
    ctrl.expectOne('/api/p').flush([]);
    expect(traces[1]).toMatchObject({ attempt: 2, retryEvidence: 'similar' });
    expect(diags.find((d) => d.code === 'NRT005')).toMatchObject({ confidence: 'unknown' });
    expect(diags.find((d) => d.code === 'NRT005')!.message).toContain('possible retry pattern');
  });

  it('does not classify repeated subscriptions or later calls as retries', () => {
    const clock = mockClock();
    const { http, ctrl, traces } = setup({ retryWindowMs: 1000 });
    const obs = http.get('/api/p');
    obs.subscribe();
    obs.subscribe();
    ctrl.match('/api/p').forEach((r) => r.flush([]));
    http.get('/api/q').subscribe({ error: () => undefined });
    ctrl.expectOne('/api/q').flush(null, { status: 500, statusText: 'E' });
    clock.advance(2000);
    http.get('/api/q').subscribe();
    ctrl.expectOne('/api/q').flush([]);
    expect(traces.map((t) => t.attempt)).toEqual([1, 1, 1, 1]);
    expect(traces.some((t) => t.retryEvidence)).toBe(false);
  });

  it('can be switched off', () => {
    mockClock();
    const { http, ctrl, traces, diags } = setup({ detectRetries: false });
    http.get('/api/p').pipe(retry(1)).subscribe();
    ctrl.expectOne('/api/p').flush(null, { status: 503, statusText: 'U' });
    ctrl.expectOne('/api/p').flush([]);
    expect(traces.map((t) => t.attempt)).toEqual([1, 1]);
    expect(codes(diags)).not.toContain('NRT005');
  });
});
