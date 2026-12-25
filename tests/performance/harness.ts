// Drives the real interceptor against a synchronous, controlled backend, so the
// measurements isolate the library's own overhead from network variability.
import { HttpEventType, HttpRequest, HttpResponse, type HttpEvent, type HttpHandlerFn } from '@angular/common/http';
import { EnvironmentInjector, createEnvironmentInjector, provideZonelessChangeDetection, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject, of, type Observable } from 'rxjs';
import { REQUEST_TRACE_CONFIG, type RequestTraceConfig } from '../../projects/wisen-ngrequesttrace/src/lib/config';
import { RequestTraceEngine } from '../../projects/wisen-ngrequesttrace/src/lib/engine';
import { requestTraceInterceptor } from '../../projects/wisen-ngrequesttrace/src/lib/interceptor';
import { RequestTraceService } from '../../projects/wisen-ngrequesttrace/src/lib/service';

let root: EnvironmentInjector | undefined;

const response = new HttpResponse({ status: 200, body: null });
const sent: HttpEvent<unknown> = { type: HttpEventType.Sent };
export const syncBackend: HttpHandlerFn = () => of(sent, response);

/** A fresh, isolated engine (own injector) with the given configuration. */
export function harness(config: RequestTraceConfig = {}) {
  if (!root) {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    root = TestBed.inject(EnvironmentInjector);
  }
  const injector = createEnvironmentInjector(
    [{ provide: REQUEST_TRACE_CONFIG, useValue: { console: false, ...config } }, RequestTraceEngine, RequestTraceService],
    root,
  );
  const run = (req: HttpRequest<unknown>, next: HttpHandlerFn = syncBackend): Observable<HttpEvent<unknown>> =>
    runInInjectionContext(injector, () => requestTraceInterceptor(req, next));
  return { injector, run, service: injector.get(RequestTraceService), engine: injector.get(RequestTraceEngine) };
}

export const requests = (n: number) => Array.from({ length: n }, (_, i) => new HttpRequest('GET', `/api/items/${i}?page=${i % 7}&sort=name`));

/** A backend that stays pending until `release()`, for concurrency workloads. */
export function pendingBackend() {
  const gate = new Subject<HttpEvent<unknown>>();
  const next: HttpHandlerFn = () => gate.asObservable();
  return {
    next,
    release() {
      gate.next(response);
      gate.complete();
    },
  };
}
