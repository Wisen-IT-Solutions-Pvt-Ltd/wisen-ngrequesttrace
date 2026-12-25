// @vitest-environment node
import { HttpClient, HttpResponse, provideHttpClient, withFetch, withInterceptors, type HttpInterceptorFn } from '@angular/common/http';
import { Component, InjectionToken, inject, provideZonelessChangeDetection } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { bootstrapApplication, provideClientHydration, withHttpTransferCacheOptions, type BootstrapContext } from '@angular/platform-browser';
import { provideServerRendering, renderApplication } from '@angular/platform-server';
import { map, timer } from 'rxjs';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RequestTraceService, provideRequestTrace, provideRequestTraceReporter, requestTraceInterceptor, traceContext, type FinishedRequestTrace, type RequestTraceConfig } from 'wisen-ngrequesttrace';

/** A controlled backend with latency, registered after the tracing interceptor. */
const mockBackend: HttpInterceptorFn = (req) => {
  const u = new URL(req.urlWithParams, 'http://x');
  return timer(Number(u.searchParams.get('ms'))).pipe(map(() => new HttpResponse({ status: 200, url: req.url, body: { user: u.pathname.split('/')[3] } })));
};

/** Per-application request data (static fields would race between concurrent renders). */
const USER = new InjectionToken<{ name: string; delay: number; base: string }>('USER');

// A real HTTP server for the transfer-cache test: Angular's transfer cache is a
// root interceptor that runs inside user interceptors, so it needs a real backend.
let server: Server;
let origin = '';
beforeAll(async () => {
  server = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ user: req.url!.split('/')[3]!.split('?')[0] })));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

@Component({ selector: 'app-root', template: '<h1>{{ profile()?.user }}</h1><p>{{ count }}</p>' })
class App {
  private readonly http = inject(HttpClient);
  private readonly user = inject(USER);
  readonly count = inject(RequestTraceService).history().length;
  readonly profile = toSignal(this.http.get<{ user: string }>(`${this.user.base}/api/users/${this.user.name}?ms=${this.user.delay}`, { context: traceContext({ component: 'App' }) }));
}

function render(user: string, delay: number, seen: FinishedRequestTrace[], config: RequestTraceConfig = {}, hydration = false) {
  return renderApplication(
    (context: BootstrapContext) =>
      bootstrapApplication(
        App,
        {
          providers: [
            provideZonelessChangeDetection(),
            provideServerRendering(),
            { provide: USER, useValue: { name: user, delay, base: hydration ? origin : '' } },
            provideHttpClient(withFetch(), withInterceptors(hydration ? [requestTraceInterceptor] : [requestTraceInterceptor, mockBackend])),
            provideRequestTrace(config),
            provideRequestTraceReporter({ report: (t) => seen.push(t) }),
            ...(hydration ? [provideClientHydration(withHttpTransferCacheOptions({}))] : []),
          ],
        },
        context,
      ),
    { document: '<html><head></head><body><app-root></app-root></body></html>', url: `/profile/${user}` },
  );
}

describe('server-side rendering', () => {
  it('isolates trace state between concurrent renders', async () => {
    const a: FinishedRequestTrace[] = [];
    const b: FinishedRequestTrace[] = [];
    const [htmlA, htmlB] = await Promise.all([render('alice', 30, a), render('bob', 5, b)]);
    expect(htmlA).toContain('<h1>alice</h1>');
    expect(htmlB).toContain('<h1>bob</h1>');
    expect(a.map((t) => t.url)).toEqual(['/api/users/alice?ms=*']);
    expect(b.map((t) => t.url)).toEqual(['/api/users/bob?ms=*']);
    expect(a[0]!.id).not.toBe(b[0]!.id);
    expect(a[0]).toMatchObject({ status: 'success', source: { component: 'App' } });
    // Each application starts with an empty history (no process-global state).
    expect(htmlA).toContain('<p>0</p>');
    expect(htmlB).toContain('<p>0</p>');
  });

  it('keeps console output off on the server by default', async () => {
    const spies = (['log', 'warn', 'error', 'group', 'groupCollapsed'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const printed = () => spies.flatMap((s) => s.mock.calls).filter((c) => String(c[0]).includes('[RequestTrace]'));
    const seen: FinishedRequestTrace[] = [];
    await render('carol', 30, seen, { slowRequestThreshold: 5, console: { logTraces: true } });
    expect(seen[0]!.diagnostics.map((d) => d.code)).toContain('NRT003');
    expect(printed()).toEqual([]);
  });

  it('can disable tracing on the server', async () => {
    const seen: FinishedRequestTrace[] = [];
    const html = await render('dave', 1, seen, { server: { enabled: false } });
    expect(html).toContain('<h1>dave</h1>');
    expect(seen).toEqual([]);
  });

  it('never serializes traces into hydration state', async () => {
    const seen: FinishedRequestTrace[] = [];
    const html = await render('erin', 1, seen, {}, true);
    expect(seen.map((t) => t.url)).toEqual([`${origin}/api/users/erin?ms=*`]);
    const state = /<script id="ng-state" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    expect(state).toContain('erin');
    expect(state).not.toContain(seen[0]!.id);
    expect(state).not.toMatch(/schemaVersion|RequestTrace|NRT0/);
  });
});
