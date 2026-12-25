import { type HttpClient } from '@angular/common/http';
import { type HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  Subject,
  catchError,
  concatMap,
  exhaustMap,
  from,
  map,
  mergeMap,
  of,
  retry,
  share,
  shareReplay,
  switchMap,
  takeUntil,
  tap,
  timeout,
  type Observable,
} from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setup } from '../helpers';

type Log = string[];
type Scenario = (http: HttpClient, ctrl: HttpTestingController, log: Log) => void | Promise<void>;

/** Records everything a subscriber sees. */
function observe<T>(obs: Observable<T>, log: Log, name = 's') {
  return obs.subscribe({
    next: (v) => log.push(`${name}:next:${JSON.stringify(v)}`),
    error: (e: { status?: number; name?: string }) => log.push(`${name}:error:${e.status ?? e.name}`),
    complete: () => log.push(`${name}:complete`),
  });
}

/** Flushes every open request, logging what the backend saw. */
function serve(ctrl: HttpTestingController, log: Log, status = 200) {
  for (const r of ctrl.match(() => true)) {
    log.push(`backend:${r.request.method} ${r.request.urlWithParams}${r.cancelled ? ' (cancelled)' : ''}`);
    if (!r.cancelled) status >= 400 ? r.flush(null, { status, statusText: 'E' }) : r.flush({ url: r.request.url });
  }
}

/** Runs a scenario without and with the tracing interceptor; both runs must be identical. */
async function compare(scenario: Scenario) {
  const runs: { log: Log; traces: number }[] = [];
  for (const untraced of [true, false]) {
    TestBed.resetTestingModule();
    const { http, ctrl, traces } = setup({}, { untraced });
    const log: Log = [];
    await scenario(http, ctrl, log);
    ctrl.verify({ ignoreCancelled: true });
    runs.push({ log, traces: traces.length });
  }
  expect(runs[1]!.log).toEqual(runs[0]!.log);
  expect(runs[0]!.log.length).toBeGreaterThan(0);
  return { log: runs[1]!.log, traces: runs[1]!.traces };
}

describe('RxJS behaviour preservation (with vs. without the interceptor)', () => {
  afterEach(() => vi.useRealTimers());

  it('map and tap', async () => {
    const r = await compare((http, ctrl, log) => {
      observe(http.get<{ url: string }>('/api/a').pipe(tap(() => log.push('tap')), map((v) => v.url.toUpperCase())), log);
      serve(ctrl, log);
    });
    expect(r.traces).toBe(1);
  });

  it('catchError', async () => {
    await compare((http, ctrl, log) => {
      observe(http.get('/api/a').pipe(catchError(() => of('fallback'))), log);
      serve(ctrl, log, 500);
    });
  });

  it('retry: same number of backend requests', async () => {
    const r = await compare((http, ctrl, log) => {
      observe(http.get('/api/a').pipe(retry(2)), log);
      serve(ctrl, log, 503);
      serve(ctrl, log, 503);
      serve(ctrl, log);
    });
    expect(r.log.filter((l) => l.startsWith('backend')).length).toBe(3);
    expect(r.traces).toBe(3);
  });

  it('switchMap cancels the previous request identically', async () => {
    const r = await compare((http, ctrl, log) => {
      const terms = new Subject<string>();
      observe(terms.pipe(switchMap((q) => http.get('/api/search', { params: { q } }))), log);
      terms.next('a');
      terms.next('ab');
      serve(ctrl, log);
      terms.complete();
    });
    expect(r.log).toContain('backend:GET /api/search?q=a (cancelled)');
    expect(r.traces).toBe(2);
  });

  it('mergeMap, concatMap and exhaustMap', async () => {
    await compare((http, ctrl, log) => {
      observe(from(['1', '2']).pipe(mergeMap((id) => http.get(`/api/m/${id}`))), log, 'merge');
      serve(ctrl, log);
      observe(from(['1', '2']).pipe(concatMap((id) => http.get(`/api/c/${id}`))), log, 'concat');
      serve(ctrl, log);
      serve(ctrl, log);
      const clicks = new Subject<void>();
      observe(clicks.pipe(exhaustMap(() => http.get('/api/e'))), log, 'exhaust');
      clicks.next();
      clicks.next();
      serve(ctrl, log);
      clicks.complete();
    });
  });

  it('share and shareReplay keep a single execution', async () => {
    const r = await compare((http, ctrl, log) => {
      const shared = http.get('/api/s').pipe(share());
      observe(shared, log, 'a');
      observe(shared, log, 'b');
      serve(ctrl, log);
      const replayed = http.get('/api/r').pipe(shareReplay(1));
      observe(replayed, log, 'c');
      serve(ctrl, log);
      observe(replayed, log, 'd');
    });
    expect(r.log.filter((l) => l.startsWith('backend'))).toEqual(['backend:GET /api/s', 'backend:GET /api/r']);
    expect(r.traces).toBe(2);
  });

  it('takeUntil', async () => {
    await compare((http, ctrl, log) => {
      const stop = new Subject<void>();
      observe(http.get('/api/t').pipe(takeUntil(stop)), log);
      stop.next();
      serve(ctrl, log);
    });
  });

  it('timeout', async () => {
    vi.useFakeTimers();
    const r = await compare((http, ctrl, log) => {
      observe(http.get('/api/slow').pipe(timeout(100)), log);
      vi.advanceTimersByTime(150);
      serve(ctrl, log);
    });
    expect(r.log).toContain('s:error:TimeoutError');
  });

  it('delivers notifications synchronously, without added delay', async () => {
    await compare((http, ctrl, log) => {
      observe(http.get('/api/a'), log);
      serve(ctrl, log);
      log.push('after-flush');
    });
  });
});
