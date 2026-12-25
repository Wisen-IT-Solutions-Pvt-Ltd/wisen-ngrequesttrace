// A controlled local backend, registered after the tracing interceptor, so the
// playground needs no server and no third-party API. Latency comes from timers.
import { HttpErrorResponse, HttpEventType, HttpResponse, type HttpEvent, type HttpInterceptorFn } from '@angular/common/http';
import { Observable, of, throwError, timer } from 'rxjs';
import { concatMap, map } from 'rxjs/operators';

const failures = new Map<string, number>();

function respond(url: string, status: number, body: unknown, ms: number): Observable<HttpEvent<unknown>> {
  const sent = of<HttpEvent<unknown>>({ type: HttpEventType.Sent });
  const answer = timer(ms).pipe(
    concatMap(() =>
      status >= 200 && status < 300
        ? of(new HttpResponse({ status, body, url }))
        : throwError(() => new HttpErrorResponse({ status, statusText: status === 0 ? 'Unknown Error' : 'Error', url, error: status === 0 ? new ProgressEvent('error') : { detail: 'server detail (never captured)' } })),
    ),
  );
  return new Observable<HttpEvent<unknown>>((s) => {
    const a = sent.subscribe((e) => s.next(e));
    const b = answer.subscribe(s);
    return () => {
      a.unsubscribe();
      b.unsubscribe();
    };
  });
}

export const mockBackend: HttpInterceptorFn = (req) => {
  const url = new URL(req.urlWithParams, 'http://playground.local');
  const path = url.pathname;
  const delay = Number(url.searchParams.get('delay') ?? 80);
  if (path.startsWith('/api/customers')) return respond(req.url, 200, [{ id: 1, name: 'Asha' }, { id: 2, name: 'Ravi' }], delay);
  if (path === '/api/orders' && req.method === 'POST') return respond(req.url, 201, { id: 99 }, delay);
  if (path === '/api/orders') return respond(req.url, 422, null, delay);
  if (path === '/api/products') {
    // Fails twice, then succeeds: a retry sequence.
    const n = (failures.get('products') ?? 0) + 1;
    failures.set('products', n % 3);
    return respond(req.url, n % 3 === 0 ? 200 : 503, ['pen', 'ink'], delay);
  }
  if (path === '/api/reports') return respond(req.url, 200, { rows: 10 }, Number(url.searchParams.get('delay') ?? 2600));
  if (path === '/api/search') return respond(req.url, 200, [`result for ${url.searchParams.get('q')}`], 300);
  if (path === '/api/offline') return respond(req.url, 0, null, 40);
  if (path === '/api/health' || path === '/api/notifications' || path === '/api/config' || path === '/api/permissions') return respond(req.url, 200, { ok: true }, delay);
  if (path === '/api/forbidden') return respond(req.url, 403, null, delay);
  return respond(req.url, 404, null, delay);
};

/** A caching interceptor that answers synthetically (no Sent event). */
const cache = new Map<string, unknown>();
export const demoCache: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/customers/cached')) return next(req);
  if (cache.has(req.url)) return of(new HttpResponse({ status: 200, body: cache.get(req.url), url: req.url }));
  return next(req).pipe(
    map((e) => {
      if (e instanceof HttpResponse) cache.set(req.url, e.body);
      return e;
    }),
  );
};
