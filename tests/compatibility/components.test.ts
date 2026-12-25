import { AsyncPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { RequestTraceService, createRequestTraceScope } from 'wisen-ngrequesttrace';
import { setup } from '../helpers';

const scope = createRequestTraceScope({ feature: 'Customers' });

@Component({
  selector: 'test-async',
  imports: [AsyncPipe],
  template: `<p>{{ (customers$ | async)?.length ?? 'loading' }}</p>`,
})
class AsyncPipeComponent {
  readonly customers$ = inject(HttpClient).get<unknown[]>('/api/customers', { context: scope.context({ component: 'AsyncPipeComponent' }) });
}

@Component({ selector: 'test-signal', template: `<p>{{ products()?.length ?? 'loading' }}</p>` })
class SignalComponent {
  readonly products = toSignal(inject(HttpClient).get<unknown[]>('/api/products', { context: scope.context({ component: 'SignalComponent' }) }));
}

@Component({ selector: 'test-destroyed', template: `<p>x</p>` })
class DestroyedComponent {
  constructor() {
    inject(HttpClient).get('/api/orders', { context: scope.context({ component: 'DestroyedComponent' }) }).pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe();
  }
}

@Component({ selector: 'test-dashboard', template: `<p>{{ trace.statistics().total }}/{{ trace.activeRequestCount() }}</p>` })
class DashboardComponent {
  readonly trace = inject(RequestTraceService);
}

describe('zoneless components', () => {
  it('AsyncPipe: renders the value, and unsubscribing on destroy is a cancellation', async () => {
    const { ctrl, traces } = setup();
    const f = TestBed.createComponent(AsyncPipeComponent);
    await f.whenStable();
    expect(f.nativeElement.textContent).toContain('loading');
    ctrl.expectOne('/api/customers').flush([1, 2]);
    await f.whenStable();
    expect(f.nativeElement.textContent).toContain('2');
    expect(traces[0]).toMatchObject({ status: 'success', source: { feature: 'Customers', component: 'AsyncPipeComponent' } });

    const g = TestBed.createComponent(AsyncPipeComponent);
    await g.whenStable();
    g.destroy();
    expect(ctrl.expectOne('/api/customers').cancelled).toBe(true);
    expect(traces[1]!.status).toBe('cancelled');
  });

  it('toSignal', async () => {
    const { ctrl, traces } = setup();
    const f = TestBed.createComponent(SignalComponent);
    ctrl.expectOne('/api/products').flush([1]);
    await f.whenStable();
    expect(f.nativeElement.textContent).toContain('1');
    expect(traces).toHaveLength(1);
  });

  it('takeUntilDestroyed: destruction cancels and the cause is not guessed', () => {
    const { ctrl, traces, diags } = setup();
    const f = TestBed.createComponent(DestroyedComponent);
    f.destroy();
    expect(ctrl.expectOne('/api/orders').cancelled).toBe(true);
    expect(traces[0]!.status).toBe('cancelled');
    expect(diags[0]!.message).toContain('is not visible to the interceptor');
  });

  it('a dashboard reading the signals updates without zone.js', async () => {
    const { http, ctrl } = setup();
    const f = TestBed.createComponent(DashboardComponent);
    await f.whenStable();
    expect(f.nativeElement.textContent).toBe('0/0');
    http.get('/api/a').subscribe();
    await f.whenStable();
    expect(f.nativeElement.textContent).toBe('1/1');
    ctrl.expectOne('/api/a').flush({});
    await f.whenStable();
    expect(f.nativeElement.textContent).toBe('1/0');
  });
});
