import type { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RequestTraceService } from 'wisen-ngrequesttrace';
import { App } from '../../projects/playground/src/app/app';
import { appConfig, reported } from '../../projects/playground/src/app/app.config';

describe('playground scenarios', () => {
  afterEach(() => vi.useRealTimers());

  it('each scenario produces the behaviour it demonstrates', async () => {
    vi.useFakeTimers();
    for (const m of ['log', 'warn', 'error', 'group', 'groupCollapsed', 'groupEnd'] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
    TestBed.configureTestingModule({ providers: appConfig.providers });
    // JIT tests cannot load templateUrl; use the same file inline.
    TestBed.overrideComponent(App, { set: { template: readFileSync('projects/playground/src/app/app.html', 'utf8'), templateUrl: undefined } as unknown as Partial<Component> });
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    const trace = TestBed.inject(RequestTraceService);
    const run = async (n: number, ms = 600) => {
      app.scenarios.find((s) => s.n === n)!.run();
      await vi.advanceTimersByTimeAsync(ms);
    };
    const codes = () => new Set(trace.getDiagnostics().map((d) => d.code));
    const last = () => trace.history().at(-1)!;

    expect(app.scenarios.map((s) => s.n)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    await run(1);
    expect(last()).toMatchObject({ status: 'success', source: { component: 'ScenarioPanel', service: 'CustomerService', method: 'getCustomers' } });
    await run(2);
    expect(last()).toMatchObject({ method: 'POST', responseStatus: 201 });
    await run(3);
    expect(last()).toMatchObject({ url: '/api/customers/:id', endpoint: 'GET /api/customers/:id' });
    await run(4);
    expect(codes()).toContain('NRT001');
    trace.clearDiagnostics();
    await run(5);
    expect(trace.getDiagnostics({ code: 'NRT001' })[0]!.message).toContain('same HttpRequest object');
    await run(6);
    expect(trace.getTraces({ correlationId: 'app-boot' })).toHaveLength(3);
    await run(7, 3000);
    expect(codes()).toContain('NRT003');
    await run(8);
    expect(trace.getTraces({ status: 'error' }).map((t) => t.responseStatus ?? (t.status === 'error' ? t.error.status : 0))).toEqual(expect.arrayContaining([422, 403]));
    await run(9, 1000);
    expect(trace.getDiagnostics({ code: 'NRT005' }).at(-1)).toMatchObject({ confidence: 'confirmed', details: { finalOutcome: 'Success' } });
    await run(10, 1000);
    expect(trace.getTraces({ urlIncludes: '/api/search', status: 'cancelled' }).length).toBeGreaterThan(0);
    expect(trace.getTraces({ urlIncludes: '/api/search', status: 'success' })).toHaveLength(1);
    await run(11, 2000);
    expect(trace.getTraces({ component: 'ShortLivedComponent', status: 'cancelled' })).toHaveLength(1);
    await run(12);
    expect(codes()).toContain('NRT002');
    const before = trace.statistics().total;
    await run(13);
    await run(14);
    expect(trace.statistics().total).toBe(before);
    await run(15);
    expect(last().url).toBe('/api/customers/:id?access_token=*&page=*');
    expect(last().source).toEqual({ component: 'PrivacyDemo', correlationId: '[redacted]' });
    await run(16, 1000);
    expect(trace.getTraces({ urlIncludes: 'cached' }).map((t) => t.sentEventObserved)).toEqual([true, false]);
    await run(17, 3600);
    expect(trace.getPendingRequests({ olderThanMs: 3000 })).toHaveLength(1);
    expect(codes()).toContain('NRT007');
    await vi.advanceTimersByTimeAsync(2000);
    await run(18, 0);
    expect(JSON.parse(app.exported())).toMatchObject({ library: 'wisen-ngrequesttrace' });
    expect(app.exported()).not.toContain('abc123');
    await run(20);
    expect(codes()).toContain('NRT011');
    expect(reported().length).toBeGreaterThan(0);
    await run(19, 0);
    expect(trace.enabled()).toBe(false);
    await run(19, 0);
    expect(trace.enabled()).toBe(true);

    await fixture.whenStable();
    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('observed executions');
    expect(text).toContain('NRT001');
    app.clear();
    expect(trace.history()).toEqual([]);
    app.runAll();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(trace.statistics().total).toBeGreaterThan(40);
  });
});
