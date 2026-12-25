import { provideZonelessChangeDetection, type EnvironmentProviders, type Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors, type HttpInterceptorFn } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { vi } from 'vitest';
import {
  provideRequestTrace,
  requestTraceInterceptor,
  RequestTraceService,
  type FinishedRequestTrace,
  type RequestDiagnostic,
  type RequestTraceConfig,
} from 'wisen-ngrequesttrace';

export interface SetupOptions {
  /** Interceptors registered before (outside) the tracing interceptor. */
  before?: HttpInterceptorFn[];
  /** Interceptors registered after (inside) the tracing interceptor. */
  after?: HttpInterceptorFn[];
  providers?: (Provider | EnvironmentProviders)[];
  /** Register no tracing interceptor at all (baseline runs). */
  untraced?: boolean;
}

export function setup(config: RequestTraceConfig = {}, opts: SetupOptions = {}) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideHttpClient(withInterceptors([...(opts.before ?? []), ...(opts.untraced ? [] : [requestTraceInterceptor]), ...(opts.after ?? [])])),
      provideHttpClientTesting(),
      provideRequestTrace({ console: false, ...config }),
      ...(opts.providers ?? []),
    ],
  });
  const trace = TestBed.inject(RequestTraceService);
  const traces: FinishedRequestTrace[] = [];
  const diags: RequestDiagnostic[] = [];
  trace.traces$.subscribe((t) => traces.push(t));
  trace.diagnostics$.subscribe((d) => diags.push(d));
  return { http: TestBed.inject(HttpClient), ctrl: TestBed.inject(HttpTestingController), trace, traces, diags };
}

/** Controls performance.now(), which the library uses for all durations and windows. */
export function mockClock(start = 1000) {
  let now = start;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  return {
    advance(ms: number) {
      now += ms;
    },
    get now() {
      return now;
    },
  };
}

export const codes = (list: readonly { code: string }[]) => list.map((d) => d.code);
export const tick = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));
