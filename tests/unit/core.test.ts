import { HttpContext, HttpContextToken } from '@angular/common/http';
import { describe, expect, it, vi } from 'vitest';
import { matches, resolveConfig } from '../../projects/wisen-ngrequesttrace/src/lib/config';
import { consoleReporter, formatDiagnostic, formatTrace } from '../../projects/wisen-ngrequesttrace/src/lib/console';
import { SKIP_TRACE, TRACE_SOURCE, mergeSource, skipRequestTrace, traceContext } from '../../projects/wisen-ngrequesttrace/src/lib/context';
import { Ring } from '../../projects/wisen-ngrequesttrace/src/lib/engine';
import * as rules from '../../projects/wisen-ngrequesttrace/src/lib/rules';
import type { FinishedRequestTrace, PendingRequestTrace, RequestDiagnostic } from '../../projects/wisen-ngrequesttrace/src/lib/models';

describe('configuration', () => {
  it('has safe defaults', () => {
    const c = resolveConfig(undefined, true, false);
    expect(c).toMatchObject({ enabled: true, allowed: true, historyLimit: 100, diagnosticLimit: 200, maxActiveTraces: 500, slow: 1000, verySlow: 5000, dupWindow: 500, dupThreshold: 2, mutations: false, cooldown: 5000 });
    expect(c.storm).toMatchObject({ enabled: true, threshold: 20, windowMs: 1000 });
    expect(c.privacy).toMatchObject({ includeQueryParams: false, includeFragments: false, includeErrorMessages: false, includeErrorStack: false, redactPathParameters: true });
    expect(c.console).toMatchObject({ enabled: true, collapsed: true, level: 'warning', logCancelled: false, logTraces: false, format: 'grouped' });
    expect(c.warnings).toEqual([]);
  });

  it('requires explicit production activation', () => {
    expect(resolveConfig({}, false, false)).toMatchObject({ allowed: false, enabled: false });
    expect(resolveConfig({ enabled: true }, false, false).enabled).toBe(false);
    expect(resolveConfig({ productionEnabled: true }, false, false)).toMatchObject({ allowed: true, enabled: true });
  });

  it('keeps server console output off unless asked, and can disable server tracing', () => {
    expect(resolveConfig({}, true, true)).toMatchObject({ enabled: true, console: { enabled: false } });
    expect(resolveConfig({ server: { console: true } }, true, true).console.enabled).toBe(true);
    expect(resolveConfig({ server: { enabled: false } }, true, true).enabled).toBe(false);
    expect(resolveConfig({ server: { enabled: false } }, true, false).enabled).toBe(true);
  });

  it('rejects invalid values with warnings', () => {
    const c = resolveConfig(
      { historyLimit: 0, duplicateThreshold: 1, verySlowRequestThreshold: 10, slowRequestThreshold: 100, stormDetection: { endpoints: [{ pattern: 'a', threshold: -1 }] }, console: false, excludeMethods: ['options'] },
      true,
      false,
    );
    expect(c.historyLimit).toBe(100);
    expect(c.dupThreshold).toBe(2);
    expect(c.verySlow).toBe(100);
    expect(c.storm.endpoints).toEqual([]);
    expect(c.console.enabled).toBe(false);
    expect(c.excludeMethods).toEqual(['OPTIONS']);
    expect(c.warnings).toHaveLength(4);
    expect(resolveConfig({ stormDetection: false }, true, false).storm.enabled).toBe(false);
    expect(resolveConfig({ historyLimit: 99.7 }, true, false).historyLimit).toBe(99);
  });

  it('matches substrings and regular expressions (stateful regex safe)', () => {
    const g = /api/g;
    expect(matches(['/api/'], '/api/x')).toBe(true);
    expect(matches([g], '/api/x')).toBe(true);
    expect(matches([g], '/api/x')).toBe(true);
    expect(matches(['/b'], '/api/x')).toBe(false);
  });
});

describe('context helpers', () => {
  it('never mutates the context passed in', () => {
    const T = new HttpContextToken(() => 1);
    const base = new HttpContext().set(T, 2);
    const ctx = traceContext({ component: 'A' }, base);
    expect(ctx).not.toBe(base);
    expect(ctx.get(T)).toBe(2);
    expect(base.has(TRACE_SOURCE)).toBe(false);
    const merged = traceContext({ method: 'm', tags: ['b'] }, traceContext({ component: 'A', tags: ['a'] }));
    expect(merged.get(TRACE_SOURCE)).toEqual({ component: 'A', method: 'm', tags: ['a', 'b'] });
    const skip = skipRequestTrace(ctx);
    expect(skip.get(SKIP_TRACE)).toBe(true);
    expect(skip.get(T)).toBe(2);
    expect(ctx.has(SKIP_TRACE)).toBe(false);
    expect(skipRequestTrace().get(SKIP_TRACE)).toBe(true);
  });

  it('merges sources with later labels winning', () => {
    expect(mergeSource({ component: 'A', expect: ['polling'] }, { component: 'B', expect: ['retries', 'polling'] })).toEqual({ component: 'B', expect: ['polling', 'retries'] });
    expect(mergeSource(undefined, undefined)).toEqual({});
  });
});

describe('Ring buffer', () => {
  it('evicts the oldest item and keeps order', () => {
    const r = new Ring<number>(3);
    expect([1, 2, 3].map((n) => r.push(n))).toEqual([undefined, undefined, undefined]);
    expect(r.push(4)).toBe(1);
    expect(r.toArray()).toEqual([2, 3, 4]);
    r.clear();
    expect(r.toArray()).toEqual([]);
  });
});

const trace = (over: Partial<FinishedRequestTrace> = {}): FinishedRequestTrace =>
  ({
    schemaVersion: 1, id: 'a-1', method: 'GET', url: '/api/customers', endpoint: 'GET /api/customers', attributed: true, startedAt: 0, endedAt: 245, durationMs: 245,
    status: 'success', responseStatus: 200, sentEventObserved: true, eventCount: 2, attempt: 1, diagnostics: [],
    source: { component: 'CustomerListComponent', service: 'CustomerService', method: 'getCustomers', operation: 'list', correlationId: 'c', tags: ['t'] },
    ...over,
  }) as FinishedRequestTrace;

describe('text formatting', () => {
  it('formats traces like the documented console output', () => {
    expect(formatTrace(trace())).toBe(
      [
        '[RequestTrace] GET /api/customers', '', 'Status: SUCCESS', 'HTTP: 200', 'Duration: 245 ms', '',
        'Component: CustomerListComponent', 'Service: CustomerService', 'Method: getCustomers', 'Operation: list', 'Correlation: c', 'Tags: t', '', 'Diagnostics: None',
      ].join('\n'),
    );
    const failed = trace({ status: 'error', error: { kind: 'http', confidence: 'confirmed', status: 503, statusText: 'Unavailable' }, attempt: 2, retryEvidence: 'explicit', source: undefined } as unknown as Partial<FinishedRequestTrace>);
    const text = formatTrace(failed);
    expect(text).toContain('Error: http (503 Unavailable)');
    expect(text).toContain('Attempt: 2 (explicit)');
    expect(text).toContain('Source: Unknown');
    expect(formatTrace(trace({ status: 'error', error: { kind: 'transport', confidence: 'inferred' }, attempt: 3 }))).toContain('Attempt: 3\n');
    const pending = { ...trace(), status: 'pending', elapsedMs: 12_345.6 } as unknown as PendingRequestTrace;
    expect(formatTrace(pending)).toContain('Elapsed: 12346 ms');
  });

  it('formats diagnostics with details, confidence and suggestions', () => {
    const d = { ...rules.duplicate('GET /api/customers', ['a', 'b'], ['A', 'B'], 500, 0, false), timestamp: 0 } as RequestDiagnostic;
    const text = formatDiagnostic(d);
    expect(text.split('\n')[0]).toBe('[RequestTrace] WARNING — NRT001 Possible duplicate requests');
    expect(text).toContain('sources:\n  - A\n  - B');
    expect(text).toContain('Confidence: inferred');
    expect(text).toContain('Suggestions:\n- Check repeated subscriptions');
    const bare = { ...rules.capacity('Endpoint statistics', 200), details: { empty: [] as string[] }, timestamp: 0 } as RequestDiagnostic;
    expect(formatDiagnostic(bare)).not.toContain('Traces:');
  });

  it('describes sources', () => {
    expect(rules.describeSource(undefined)).toBe('Unknown');
    expect(rules.describeSource({ component: 'C', service: 'S', method: 'm' })).toBe('C > S.m');
    expect(rules.describeSource({ service: 'S' })).toBe('S');
    expect(rules.describeSource({ method: 'm' })).toBe('m');
    expect(rules.describeSource({ feature: 'F' })).toBe('F');
    expect(rules.describeSource({ operation: 'O' })).toBe('O');
    expect(rules.describeSource({ tags: ['x'] })).toBe('Unknown');
  });

  it('gives evidence-based HTTP error suggestions for each status', () => {
    const err = (status: number) => rules.failed('GET /x', 'a', 1, { kind: 'http', confidence: 'confirmed', status }, 'S').suggestions[0];
    for (const s of [400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504]) expect(err(s)).toBeTruthy();
    expect(err(418)).toContain('server requirements');
    expect(err(599)).toContain('server logs');
    expect(rules.failed('GET /x', 'a', 1, { kind: 'interceptor', confidence: 'unknown' }, 'S').message).toContain('an unknown error');
    expect(rules.failed('GET /x', 'a', 1, { kind: 'timeout', confidence: 'inferred' }, 'S').title).toBe('Possible timeout');
    expect(rules.failed('GET /x', 'a', 1, { kind: 'parse', confidence: 'inferred' }, 'S').message).toContain('status ?');
    expect(rules.cancelled('GET /x', 'a', 1, 'S', true).suggestions).toEqual([]);
    expect(rules.incomplete('GET /x', 'a', 1, true).severity).toBe('info');
    expect(rules.retry('GET /x', [], ['Attempt 1'], 'Success', 'confirmed', false, true).severity).toBe('info');
    expect(rules.retry('GET /x', [], ['Attempt 1'], 'Failed', 'unknown', false, false).suggestions[0]).toContain('transient');
    expect(rules.slow('GET /x', 'a', 9, 5, false, undefined, 'S').message).not.toContain('status');
    expect(rules.storm(3, 100, 'GET /x', 3, [], 'GET /x').message).toContain('for GET /x');
  });
});

describe('console reporter', () => {
  const diag = (code: RequestDiagnostic['code'], severity: RequestDiagnostic['severity']) => ({ ...rules.capacity('x', 1), code, severity, timestamp: 0 }) as RequestDiagnostic;
  const base = resolveConfig({}, true, false).console;
  const spies = () => ({
    group: vi.spyOn(console, 'group').mockImplementation(() => undefined),
    collapsed: vi.spyOn(console, 'groupCollapsed').mockImplementation(() => undefined),
    end: vi.spyOn(console, 'groupEnd').mockImplementation(() => undefined),
    log: vi.spyOn(console, 'log').mockImplementation(() => undefined),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => undefined),
    error: vi.spyOn(console, 'error').mockImplementation(() => undefined),
  });

  it('prints diagnostics at or above the level in collapsed groups', () => {
    const s = spies();
    const r = consoleReporter(base);
    r.diagnostic!(diag('NRT010', 'info'));
    r.diagnostic!(diag('NRT001', 'warning'));
    r.diagnostic!(diag('NRT006', 'error'));
    r.report(trace());
    expect(s.collapsed.mock.calls.map((c) => String(c[0]).split(' — ')[1]?.slice(0, 6))).toEqual(['NRT001', 'NRT006']);
    expect(s.warn).toHaveBeenCalledTimes(1);
    expect(s.error).toHaveBeenCalledTimes(1);
    expect(s.end).toHaveBeenCalledTimes(2);
  });

  it('supports codes, errorsOnly, cancellation, trace logging and formats', () => {
    const s = spies();
    consoleReporter({ ...base, codes: ['NRT001'] }).diagnostic!(diag('NRT006', 'error'));
    consoleReporter({ ...base, codes: ['NRT001'] }).diagnostic!(diag('NRT001', 'warning'));
    consoleReporter({ ...base, errorsOnly: true }).diagnostic!(diag('NRT003', 'warning'));
    consoleReporter({ ...base, level: 'info' }).diagnostic!(diag('NRT004', 'info'));
    consoleReporter({ ...base, level: 'info', logCancelled: true }).diagnostic!(diag('NRT004', 'info'));
    expect(s.collapsed).toHaveBeenCalledTimes(2);

    const errorsOnly = consoleReporter({ ...base, errorsOnly: true });
    errorsOnly.report(trace());
    errorsOnly.report(trace({ status: 'error', error: { kind: 'http', confidence: 'confirmed', status: 500 } }));
    const all = consoleReporter({ ...base, logTraces: true, collapsed: false });
    all.report(trace());
    all.report(trace({ status: 'cancelled' }));
    consoleReporter({ ...base, logTraces: true, logCancelled: true, format: 'plain' }).report(trace({ status: 'cancelled' }));
    expect(s.group).toHaveBeenCalledTimes(1);
    expect(s.error).toHaveBeenCalledTimes(1);
    expect(s.log.mock.calls.at(-1)![0]).toContain('[RequestTrace] GET /api/customers\nStatus: CANCELLED');

    consoleReporter({ ...base, format: 'json' }).diagnostic!(diag('NRT001', 'warning'));
    expect(JSON.parse(String(s.warn.mock.calls.at(-1)![0]))).toMatchObject({ code: 'NRT001' });
  });
});
