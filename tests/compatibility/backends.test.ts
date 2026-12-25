import { HttpClient, HttpResponse, provideHttpClient, withFetch, withInterceptors, type HttpInterceptorFn } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { firstValueFrom, of } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestTraceService, provideRequestTrace, requestTraceInterceptor, type FailedRequestTrace } from 'wisen-ngrequesttrace';

// A real local backend: the requests below go over the loopback network.
let server: Server;
let base = '';
let closedPort = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.url?.startsWith('/old')) {
      res.writeHead(302, { Location: '/new' }).end();
    } else if (req.url?.startsWith('/fail')) {
      res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"detail":"internal secret"}');
    } else if (req.url?.startsWith('/html')) {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>not json</html>');
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ path: req.url }));
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
  closedPort = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
});

afterAll(() => new Promise((r) => server.close(r)));

function configure(fetch: boolean, interceptors: HttpInterceptorFn[] = [requestTraceInterceptor]) {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      fetch ? provideHttpClient(withFetch(), withInterceptors(interceptors)) : provideHttpClient(withInterceptors(interceptors)),
      provideRequestTrace({ console: false }),
    ],
  });
  return { http: TestBed.inject(HttpClient), trace: TestBed.inject(RequestTraceService) };
}

const settle = <T>(p: Promise<T>) => p.then(() => undefined, () => undefined);

for (const backend of ['XMLHttpRequest (jsdom)', 'fetch'] as const) {
  const useFetch = backend === 'fetch';
  describe(`real ${backend} backend`, () => {
    // Node's native fetch rejects jsdom's AbortSignal (a test-environment
    // mismatch), so the fetch runs drop the signal. Cancellation is covered elsewhere.
    if (useFetch) {
      const real = globalThis.fetch;
      beforeEach(() => vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => real(input, { ...init, signal: null })));
      afterEach(() => vi.unstubAllGlobals());
    }
    it('traces a successful request with the backend Sent event', async () => {
      const { http, trace } = configure(useFetch);
      const body = await firstValueFrom(http.get<{ path: string }>(`${base}/api/customers?page=2`));
      expect(body.path).toBe('/api/customers?page=2');
      expect(trace.history()[0]).toMatchObject({ status: 'success', responseStatus: 200, sentEventObserved: true, url: `${base}/api/customers?page=*` });
      expect(trace.history()[0]!.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('records a server error without its body', async () => {
      const { http, trace } = configure(useFetch);
      await settle(firstValueFrom(http.get(`${base}/fail`)));
      const t = trace.history()[0] as FailedRequestTrace;
      expect(t.error).toMatchObject({ kind: 'http', status: 500 });
      expect(JSON.stringify(trace.exportJSON())).not.toContain('internal secret');
    });

    it('records a refused connection as a possible transport failure', async () => {
      const { http, trace } = configure(useFetch);
      await settle(firstValueFrom(http.get(`http://127.0.0.1:${closedPort}/x`)));
      expect((trace.history()[0] as FailedRequestTrace).error).toMatchObject({ kind: 'transport', status: 0 });
      expect(trace.diagnostics().map((d) => d.code)).toEqual(['NRT011']);
    });

    it('records a response parsing error', async () => {
      const { http, trace } = configure(useFetch);
      await settle(firstValueFrom(http.get(`${base}/html`)));
      expect((trace.history()[0] as FailedRequestTrace).error.kind).toBe('parse');
      expect(trace.exportJSON()).not.toContain('not json');
    });

    it('treats an unsubscribe after the response (firstValueFrom, take(1)) as success, not cancellation', async () => {
      const { http, trace } = configure(useFetch);
      await firstValueFrom(http.get(`${base}/api/a`));
      expect(trace.history()[0]!.status).toBe('success');
      expect(trace.diagnostics()).toEqual([]);
    });

    it('records redirects', async () => {
      const { http, trace } = configure(useFetch);
      await firstValueFrom(http.get(`${base}/old`));
      expect(trace.history()[0]).toMatchObject({ responseUrl: `${base}/new`, redirected: true });
    });
  });
}

describe('synthetic caching interceptors', () => {
  const real = globalThis.fetch;
  beforeEach(() => vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => real(input, { ...init, signal: null })));
  afterEach(() => vi.unstubAllGlobals());
  const cache: HttpInterceptorFn = (req, next) => (req.url.endsWith('/cached') ? of(new HttpResponse({ status: 200, body: { cached: true } })) : next(req));

  it('a cache registered before the tracing interceptor hides cache hits from it', async () => {
    const { http, trace } = configure(true, [cache, requestTraceInterceptor]);
    expect(await firstValueFrom(http.get(`${base}/cached`))).toEqual({ cached: true });
    expect(trace.history()).toEqual([]);
  });

  it('a cache registered after it is traced, without a Sent event', async () => {
    const { http, trace } = configure(true, [requestTraceInterceptor, cache]);
    await firstValueFrom(http.get(`${base}/cached`));
    await firstValueFrom(http.get(`${base}/live`));
    expect(trace.history().map((t) => t.sentEventObserved)).toEqual([false, true]);
  });
});
