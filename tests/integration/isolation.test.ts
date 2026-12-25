import { HttpEventType, type HttpEvent, type HttpInterceptorFn } from '@angular/common/http';
import { computed } from '@angular/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { setup } from '../helpers';

describe('diagnostic failure isolation', () => {
  it('a malformed event from a custom interceptor does not affect the request', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const weird = {
      type: HttpEventType.Response,
      get status(): number {
        throw new Error('getter bug');
      },
    } as unknown as HttpEvent<unknown>;
    const odd: HttpInterceptorFn = () => of(weird);
    const { http, traces } = setup({ console: { level: 'error' } }, { after: [odd] });
    const seen: unknown[] = [];
    http.request('GET', '/api/a', { observe: 'events' }).subscribe({ next: (e) => seen.push(e), complete: () => seen.push('done') });
    expect(seen).toEqual([weird, 'done']);
    expect(traces).toHaveLength(1);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('internal diagnostic error'))).toHaveLength(1);
  });

  it('a request started inside computed() is traced although Angular rejects the signal write there', () => {
    const { http, ctrl, trace } = setup();
    const c = computed(() => {
      http.get('/api/in-computed').subscribe();
      return 1;
    });
    expect(c()).toBe(1);
    ctrl.expectOne('/api/in-computed').flush({});
    expect(trace.getTraces().map((t) => t.url)).toEqual(['/api/in-computed']);
  });

  it('printSummary prints endpoint and source tables', () => {
    const table = vi.spyOn(console, 'table').mockImplementation(() => undefined);
    const { http, ctrl, trace } = setup();
    http.get('/api/a').subscribe();
    ctrl.expectOne('/api/a').flush({});
    trace.printSummary();
    expect(table.mock.calls[0]![0]).toEqual([{ endpoint: 'GET /api/a', count: 1, avgMs: expect.any(Number) as number, errors: 0, cancelled: 0 }]);
    expect(table.mock.calls[1]![0]).toEqual([{ source: 'Unknown', requests: 1, errors: 0 }]);
  });
});
