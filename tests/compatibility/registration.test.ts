import { HttpClient, provideHttpClient, withInterceptors, withRequestsMadeViaParent } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { RequestTraceService, provideRequestTrace, requestTraceInterceptor, withRequestTrace } from 'wisen-ngrequesttrace';

describe('interceptor registration', () => {
  it('withRequestTrace() registers the interceptor through public APIs', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideHttpClient(withRequestTrace()), provideHttpClientTesting()] });
    TestBed.inject(HttpClient).get('/api/a').subscribe();
    TestBed.inject(HttpTestingController).expectOne('/api/a').flush({});
    expect(TestBed.inject(RequestTraceService).history()).toHaveLength(1);
  });

  it('works without provideRequestTrace(), using defaults', () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideHttpClient(withInterceptors([requestTraceInterceptor])), provideHttpClientTesting()] });
    TestBed.inject(HttpClient).get('/api/a').subscribe();
    TestBed.inject(HttpTestingController).expectOne('/api/a').flush({});
    expect(TestBed.inject(RequestTraceService).history()).toHaveLength(1);
  });

  it('registered twice in one provideHttpClient: Angular de-duplicates it, one trace', () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withInterceptors([requestTraceInterceptor]), withRequestTrace()),
        provideHttpClientTesting(),
        provideRequestTrace({ console: false }),
      ],
    });
    TestBed.inject(HttpClient).get('/api/a').subscribe();
    TestBed.inject(HttpTestingController).expectOne('/api/a').flush({});
    expect(TestBed.inject(RequestTraceService).history()).toHaveLength(1);
  });

  it('registered in a parent and a child HttpClient: traced once, with one warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideHttpClient(withRequestTrace()), provideHttpClientTesting(), provideRequestTrace()],
    });
    const child = createEnvironmentInjector([provideHttpClient(withRequestTrace(), withRequestsMadeViaParent())], TestBed.inject(EnvironmentInjector));
    const http = child.get(HttpClient);
    http.get('/api/a').subscribe();
    http.get('/api/b').subscribe();
    const ctrl = TestBed.inject(HttpTestingController);
    ctrl.expectOne('/api/a').flush({});
    ctrl.expectOne('/api/b').flush({});
    expect(TestBed.inject(RequestTraceService).history()).toHaveLength(2);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('runs more than once'))).toHaveLength(1);
    child.destroy();
  });
});
