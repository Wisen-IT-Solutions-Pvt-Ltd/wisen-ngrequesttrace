import { HttpErrorResponse, HttpEventType, HttpResponse, type HttpEvent, type HttpInterceptorFn } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { EMPTY, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { formatTrace, skipRequestTrace, traceContext, type FailedRequestTrace } from 'wisen-ngrequesttrace';
import { codes, mockClock, setup } from '../helpers';

describe('requestTraceInterceptor: lifecycle', () => {
  it('records a successful execution with timing, status and attribution', () => {
    const clock = mockClock();
    const { http, ctrl, trace, traces } = setup();
    const seen: unknown[] = [];
    http.get('/api/customers', { context: traceContext({ component: 'CustomerListComponent', service: 'CustomerService', method: 'loadCustomers' }) }).subscribe((v) => seen.push(v));

    expect(trace.pendingRequests()).toHaveLength(1);
    expect(trace.activeRequestCount()).toBe(1);
    clock.advance(245);
    ctrl.expectOne('/api/customers').flush([{ id: 1 }]);

    expect(seen).toEqual([[{ id: 1 }]]);
    expect(traces).toHaveLength(1);
    const t = traces[0]!;
    expect(t).toMatchObject({
      schemaVersion: 1,
      method: 'GET',
      url: '/api/customers',
      endpoint: 'GET /api/customers',
      status: 'success',
      responseStatus: 200,
      durationMs: 245,
      attributed: true,
      sentEventObserved: true,
      attempt: 1,
      source: { component: 'CustomerListComponent', service: 'CustomerService', method: 'loadCustomers' },
    });
    expect(t.endedAt - t.startedAt).toBe(245);
    expect(Object.isFrozen(t)).toBe(true);
    expect(trace.latestTrace()).toBe(t);
    expect(trace.history()).toEqual([t]);
    expect(trace.pendingRequests()).toEqual([]);
    expect(formatTrace(t)).toContain('Component: CustomerListComponent');
  });

  it('passes events, values and errors through unchanged (same instances)', () => {
    const { http, ctrl, traces } = setup();
    const events: HttpEvent<unknown>[] = [];
    const body = { a: 1 };
    http.get('/api/a', { observe: 'events', reportProgress: true }).subscribe((e) => events.push(e));
    const req = ctrl.expectOne('/api/a');
    req.event({ type: HttpEventType.DownloadProgress, loaded: 5, total: 10 });
    req.flush(body);
    expect(events.map((e) => e.type)).toEqual([HttpEventType.Sent, HttpEventType.DownloadProgress, HttpEventType.Response]);
    expect((events[2] as HttpResponse<unknown>).body).toEqual(body);
    expect(traces[0]).toMatchObject({ eventCount: 3, downloadedBytes: 5, totalBytes: 10 });

    let caught: unknown;
    http.get('/api/b').subscribe({ error: (e: unknown) => (caught = e) });
    ctrl.expectOne('/api/b').flush('nope', { status: 404, statusText: 'Not Found' });
    expect(caught).toBeInstanceOf(HttpErrorResponse);
    expect((caught as HttpErrorResponse).status).toBe(404);
    expect((caught as HttpErrorResponse).error).toBe('nope');
  });

  it('records HTTP errors without the server body and raises NRT006', () => {
    const { http, ctrl, traces, diags } = setup();
    http.post('/api/customers', { name: 'x' }, { context: traceContext({ service: 'CustomerService', method: 'createCustomer' }) }).subscribe({ error: () => undefined });
    ctrl.expectOne('/api/customers').flush({ secret: 'server detail' }, { status: 422, statusText: 'Unprocessable Entity' });
    const t = traces[0] as FailedRequestTrace;
    expect(t.status).toBe('error');
    expect(t.error).toEqual({ kind: 'http', confidence: 'confirmed', status: 422, statusText: 'Unprocessable Entity', name: 'HttpErrorResponse' });
    expect(JSON.stringify(t)).not.toContain('server detail');
    expect(codes(diags)).toEqual(['NRT006']);
    expect(diags[0]!.message).toContain('HTTP 422');
    expect(diags[0]!.suggestions[0]).toContain('validation');
  });

  it('classifies status 0 as a possible transport failure, never as CORS', () => {
    const { http, ctrl, traces, diags } = setup();
    http.get('/api/x').subscribe({ error: () => undefined });
    ctrl.expectOne('/api/x').error(new ProgressEvent('error'));
    expect((traces[0] as FailedRequestTrace).error).toMatchObject({ kind: 'transport', confidence: 'inferred', status: 0 });
    expect(diags[0]).toMatchObject({ code: 'NRT011', title: 'Possible transport failure', confidence: 'inferred' });
    expect(diags[0]!.message).toContain('does not prove a CORS problem');

    http.get('/api/y').subscribe({ error: () => undefined });
    ctrl.expectOne('/api/y').error(new ProgressEvent('timeout'));
    expect((traces[1] as FailedRequestTrace).error.kind).toBe('timeout');
  });

  it('classifies response parsing errors (NRT014) and non-HTTP errors', () => {
    const parseError: HttpInterceptorFn = () =>
      throwError(() => new HttpErrorResponse({ status: 200, url: '/api/p', error: { error: new SyntaxError('bad'), text: '<html>' } }));
    const { http, traces, diags } = setup({}, { after: [parseError] });
    http.get('/api/p').subscribe({ error: () => undefined });
    expect((traces[0] as FailedRequestTrace).error).toMatchObject({ kind: 'parse', confidence: 'confirmed', status: 200 });
    expect(codes(diags)).toEqual(['NRT014']);
    expect(JSON.stringify(traces[0])).not.toContain('<html>');
  });

  it('records synchronous interceptor errors and rethrows them', () => {
    const boom = new Error('sync');
    const thrower: HttpInterceptorFn = () => {
      throw boom;
    };
    const { http, traces, diags } = setup({}, { after: [thrower] });
    let caught: unknown;
    http.get('/api/s').subscribe({ error: (e: unknown) => (caught = e) });
    expect(caught).toBe(boom);
    expect((traces[0] as FailedRequestTrace).error).toEqual({ kind: 'interceptor', confidence: 'unknown', name: 'Error' });
    expect(diags[0]).toMatchObject({ code: 'NRT006', confidence: 'unknown' });
  });

  it('handles synthetic synchronous responses (no Sent event)', () => {
    const cache: HttpInterceptorFn = (req) => of(new HttpResponse({ status: 200, body: 'cached', url: req.url }));
    const { http, traces } = setup({}, { after: [cache] });
    let v: unknown;
    http.get('/api/c', { responseType: 'text' }).subscribe((x) => (v = x));
    expect(v).toBe('cached');
    expect(traces[0]).toMatchObject({ status: 'success', sentEventObserved: false, responseStatus: 200, eventCount: 1 });
  });

  it('marks an empty completion as incomplete (NRT013), not success or cancellation', () => {
    const empty: HttpInterceptorFn = () => EMPTY;
    const { http, traces, diags } = setup({}, { after: [empty] });
    let completed = false;
    http.get('/api/e').subscribe({ complete: () => (completed = true) });
    expect(completed).toBe(true);
    expect(traces[0]!.status).toBe('incomplete');
    expect(diags[0]).toMatchObject({ code: 'NRT013', severity: 'warning' });
  });

  it('records upload progress', () => {
    const { http, ctrl, traces } = setup();
    http.post('/api/upload', 'data', { reportProgress: true, observe: 'events' }).subscribe();
    const req = ctrl.expectOne('/api/upload');
    req.event({ type: HttpEventType.UploadProgress, loaded: 50, total: 100 });
    req.flush(null);
    expect(traces[0]).toMatchObject({ uploadedBytes: 50, status: 'success' });
  });

  it('ignores progress when captureProgress is false', () => {
    const { http, ctrl, traces } = setup({ captureProgress: false });
    http.get('/api/d', { reportProgress: true, observe: 'events' }).subscribe();
    const req = ctrl.expectOne('/api/d');
    req.event({ type: HttpEventType.DownloadProgress, loaded: 5 });
    req.flush(null);
    expect(traces[0]!.downloadedBytes).toBeUndefined();
  });

  it('records the response URL sanitized and a redirect flag when the backend reports it', () => {
    const redirected: HttpInterceptorFn = () => of(new HttpResponse({ status: 200, url: '/api/new?token=abc', redirected: true }));
    const moved: HttpInterceptorFn = () => of(new HttpResponse({ status: 200, url: 'http://localhost/api/moved' }));
    const { http, traces } = setup({}, { after: [(req, next) => (req.url.includes('old') ? redirected(req, next) : moved(req, next))] });
    http.get('/api/old').subscribe();
    http.get('/api/m').subscribe();
    expect(traces[0]).toMatchObject({ responseUrl: '/api/new?token=*', redirected: true });
    expect(traces[1]).toMatchObject({ responseUrl: 'http://localhost/api/moved', redirected: true });
  });

  it('distinguishes cancellation from completion, also after progress', () => {
    const { http, ctrl, traces, diags } = setup();
    const sub = http.get('/api/slow', { reportProgress: true, observe: 'events' }).subscribe();
    const req = ctrl.expectOne('/api/slow');
    req.event({ type: HttpEventType.DownloadProgress, loaded: 1 });
    sub.unsubscribe();
    expect(req.cancelled).toBe(true);
    expect(traces[0]).toMatchObject({ status: 'cancelled', downloadedBytes: 1 });
    expect(diags[0]).toMatchObject({ code: 'NRT004', severity: 'info' });
    sub.unsubscribe();
    expect(traces).toHaveLength(1);

    const done = http.get('/api/ok').subscribe();
    ctrl.expectOne('/api/ok').flush({});
    done.unsubscribe();
    expect(traces[1]!.status).toBe('success');
  });

  it('can turn cancellation diagnostics off', () => {
    const { http, ctrl, traces, diags } = setup({ detectCancellation: false });
    http.get('/api/a').subscribe().unsubscribe();
    ctrl.expectOne('/api/a');
    expect(traces[0]!.status).toBe('cancelled');
    expect(diags).toEqual([]);
  });

  it('traces each subscription of a cold observable as one execution, adding none', () => {
    const { http, ctrl, traces } = setup();
    const customers$ = http.get('/api/customers');
    customers$.subscribe();
    customers$.subscribe();
    const reqs = ctrl.match('/api/customers');
    expect(reqs).toHaveLength(2);
    reqs.forEach((r) => r.flush([]));
    expect(traces).toHaveLength(2);
    expect(new Set(traces.map((t) => t.id)).size).toBe(2);
    ctrl.verify();
  });

  it('skips requests marked with skipRequestTrace()', () => {
    const { http, ctrl, traces, trace } = setup();
    http.get('/api/health', { context: skipRequestTrace() }).subscribe();
    ctrl.expectOne('/api/health').flush({});
    expect(traces).toEqual([]);
    expect(trace.statistics().total).toBe(0);
  });

  it('isolates reporter failures and never alters the HTTP outcome', async () => {
    const { provideRequestTraceReporter } = await import('wisen-ngrequesttrace');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { http, ctrl } = setup(
      { console: { enabled: true, level: 'error' } },
      {
        providers: [
          provideRequestTraceReporter({
            report: () => {
              throw new Error('reporter bug');
            },
            diagnostic: () => {
              throw new Error('reporter bug');
            },
          }),
        ],
      },
    );
    let v: unknown;
    http.get('/api/a').subscribe((x) => (v = x));
    ctrl.expectOne('/api/a').flush({ ok: true });
    expect(v).toEqual({ ok: true });
    let err: unknown;
    http.get('/api/b').subscribe({ error: (e: unknown) => (err = e) });
    ctrl.expectOne('/api/b').flush(null, { status: 500, statusText: 'Server Error' });
    expect(err).toBeInstanceOf(HttpErrorResponse);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('A reporter threw'))).toHaveLength(1);
  });

  it('does not trace requests a reporter starts synchronously (no recursion)', async () => {
    const { provideRequestTraceReporter } = await import('wisen-ngrequesttrace');
    const { HttpClient } = await import('@angular/common/http');
    const { inject } = await import('@angular/core');
    const { http, ctrl, traces } = setup(
      {},
      {
        providers: [
          provideRequestTraceReporter(() => {
            const client = inject(HttpClient);
            return { report: (t) => client.post('/log', t).subscribe() };
          }),
        ],
      },
    );
    http.get('/api/a').subscribe();
    ctrl.expectOne('/api/a').flush({});
    ctrl.expectOne('/log').flush({});
    expect(traces.map((t) => t.url)).toEqual(['/api/a']);
  });

  it('finalizes pending traces as incomplete when the injector is destroyed', () => {
    const { http, ctrl, trace } = setup();
    const done: string[] = [];
    trace.traces$.subscribe({ next: (t) => done.push(`${t.status}:${t.diagnostics.map((d) => d.code).join()}`), complete: () => done.push('complete') });
    http.get('/api/pending').subscribe();
    ctrl.expectOne('/api/pending');
    TestBed.resetTestingModule();
    expect(done).toEqual(['incomplete:NRT013', 'complete']);
  });
});
