import { HttpClient, HttpContext, HttpContextToken, type HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { createRequestTraceScope, formatTrace, traceContext, type RequestTraceSource } from 'wisen-ngrequesttrace';
import { codes, setup } from '../helpers';

const customerTrace = createRequestTraceScope({ service: 'CustomerService', feature: 'Customers' });

/** The documented component-to-service propagation pattern. */
@Injectable({ providedIn: 'root' })
class CustomerService {
  private readonly http = inject(HttpClient);
  getCustomers(caller?: RequestTraceSource) {
    return this.http.get('/api/customers', { context: customerTrace.context({ ...caller, method: 'getCustomers' }) });
  }
}

describe('attribution', () => {
  it('records component, service, method and feature from traceContext', () => {
    const { http, ctrl, traces } = setup();
    http
      .get('/api/customers', {
        context: traceContext({ component: 'CustomerListComponent', service: 'CustomerService', method: 'loadCustomers', feature: 'CustomerManagement', tags: ['list', 'list'] }),
      })
      .subscribe();
    ctrl.expectOne('/api/customers').flush([]);
    expect(traces[0]!.source).toEqual({ component: 'CustomerListComponent', service: 'CustomerService', method: 'loadCustomers', feature: 'CustomerManagement', tags: ['list'] });
    const text = formatTrace(traces[0]!);
    expect(text).toContain('Feature: CustomerManagement');
    expect(text).toContain('Status: SUCCESS');
  });

  it('marks requests without metadata as Source: Unknown and never invents attribution', () => {
    const { http, ctrl, traces } = setup();
    http.get('/api/x').subscribe();
    ctrl.expectOne('/api/x').flush({});
    expect(traces[0]!.source).toBeUndefined();
    expect(traces[0]!.attributed).toBe(false);
    expect(formatTrace(traces[0]!)).toContain('Source: Unknown');
  });

  it('propagates component context into a service through request scopes', () => {
    const { ctrl, traces } = setup();
    TestBed.inject(CustomerService).getCustomers({ component: 'AdminCustomerComponent' }).subscribe();
    ctrl.expectOne('/api/customers').flush([]);
    expect(traces[0]!.source).toEqual({ service: 'CustomerService', feature: 'Customers', component: 'AdminCustomerComponent', method: 'getCustomers' });
  });

  it('derives child scopes without changing the parent', () => {
    const admin = customerTrace.child({ component: 'AdminCustomerComponent', tags: ['admin'] });
    expect(customerTrace.source).toEqual({ service: 'CustomerService', feature: 'Customers' });
    expect(admin.with({ method: 'm', tags: ['x'] })).toEqual({ service: 'CustomerService', feature: 'Customers', component: 'AdminCustomerComponent', method: 'm', tags: ['admin', 'x'] });
    expect(Object.isFrozen(admin)).toBe(true);
    expect(Object.isFrozen(admin.source)).toBe(true);
  });

  it('preserves existing HttpContext tokens without mutating the original context', () => {
    const TOKEN = new HttpContextToken<string>(() => 'default');
    let seen = '';
    const reader: HttpInterceptorFn = (req, next) => {
      seen = req.context.get(TOKEN);
      return next(req);
    };
    const { http, ctrl, traces } = setup({}, { after: [reader] });
    const shared = new HttpContext().set(TOKEN, 'custom');
    http.get('/api/a', { context: traceContext({ component: 'A' }, shared) }).subscribe();
    ctrl.expectOne('/api/a').flush({});
    expect(seen).toBe('custom');
    expect(traces[0]!.source).toEqual({ component: 'A' });
    expect([...shared.keys()]).toEqual([TOKEN]);
  });

  it('does not add tokens to the request context while reading it', () => {
    let keys: unknown[] = [];
    const reader: HttpInterceptorFn = (req, next) => {
      keys = [...req.context.keys()];
      return next(req);
    };
    const { http, ctrl } = setup({}, { after: [reader] });
    http.get('/api/a').subscribe();
    ctrl.expectOne('/api/a').flush({});
    expect(keys).toEqual([]);
  });

  it('keeps concurrent requests isolated', () => {
    const { http, ctrl, traces } = setup();
    const a = createRequestTraceScope({ component: 'A' });
    const b = createRequestTraceScope({ component: 'B' });
    http.get('/api/one', { context: a.context() }).subscribe();
    http.get('/api/two', { context: b.context() }).subscribe();
    http.get('/api/three').subscribe();
    ctrl.expectOne('/api/two').flush({});
    ctrl.expectOne('/api/three').flush({});
    ctrl.expectOne('/api/one').flush({});
    expect(traces.map((t) => [t.url, t.source?.component])).toEqual([
      ['/api/two', 'B'],
      ['/api/three', undefined],
      ['/api/one', 'A'],
    ]);
  });

  it('sanitizes labels: control characters, length, secrets, unknown keys', () => {
    const { http, ctrl, traces } = setup({ privacy: { maxLabelLength: 20 } });
    const evil = { component: 'Cust\u0000omer\nList', service: 'S'.repeat(50), correlationId: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig', extra: 'dropped' } as RequestTraceSource;
    http.get('/api/a', { context: traceContext(evil) }).subscribe();
    ctrl.expectOne('/api/a').flush({});
    expect(traces[0]!.source).toEqual({ component: 'Cust omer List', service: `${'S'.repeat(19)}…`, correlationId: '[redacted]' });
  });

  it('uses an explicit endpoint template for aggregation', () => {
    const { http, ctrl, traces, trace } = setup();
    for (const id of [1, 2]) http.get(`/api/customers/${id}`, { context: traceContext({ service: 'CustomerService', endpoint: 'GET /api/customers/:id' }) }).subscribe();
    ctrl.match((r) => r.url.startsWith('/api/customers/')).forEach((r) => r.flush({}));
    expect(traces.map((t) => t.url)).toEqual(['/api/customers/:id', '/api/customers/:id']);
    expect(trace.getEndpointStatistics()).toMatchObject([{ endpoint: 'GET /api/customers/:id', count: 2 }]);
  });

  it('reports unattributed requests once per endpoint when asked (NRT010)', () => {
    const { http, ctrl, diags } = setup({ reportUnattributed: true, detectDuplicates: false });
    http.get('/api/u').subscribe();
    http.get('/api/u').subscribe();
    http.get('/api/v', { context: traceContext({ component: 'C' }) }).subscribe();
    ctrl.match(() => true).forEach((r) => r.flush({}));
    expect(codes(diags)).toEqual(['NRT010']);
  });
});
