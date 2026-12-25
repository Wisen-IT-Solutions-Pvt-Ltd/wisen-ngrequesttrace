import { DestroyRef, Injectable, PLATFORM_ID, inject, isDevMode, signal } from '@angular/core';
import { isPlatformServer } from '@angular/common';
import { HttpEventType, type HttpEvent, type HttpRequest } from '@angular/common/http';
import { Subject } from 'rxjs';
import { REQUEST_TRACE_CONFIG, REQUEST_TRACE_REPORTERS, matches, resolveConfig, type Resolved } from './config';
import { consoleReporter } from './console';
import { SKIP_TRACE, TRACE_SOURCE, peek } from './context';
import {
  TRACE_SCHEMA_VERSION,
  type FinishedRequestTrace,
  type PendingRequestTrace,
  type RequestDiagnostic,
  type RequestTraceExpectation,
  type RequestTraceReporter,
  type RequestTraceSource,
  type RetryEvidence,
  type SanitizedRequestError,
} from './models';
import { requestKey, sanitizeError, sanitizeSource, sanitizeUrl } from './privacy';
import * as rules from './rules';
import type { DiagnosticDraft } from './rules';

/** Monotonic clock where available (browsers, Node), wall clock otherwise. */
export const clock = (): number => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
const round = (n: number) => Math.round(n * 10) / 10;

/** Fixed-capacity ring buffer; `push` returns the evicted item. */
export class Ring<T> {
  private a: (T | undefined)[];
  private h = 0;
  size = 0;
  constructor(readonly cap: number) {
    this.a = new Array<T | undefined>(cap);
  }
  push(v: T): T | undefined {
    if (this.size < this.cap) {
      this.a[(this.h + this.size++) % this.cap] = v;
      return undefined;
    }
    const old = this.a[this.h];
    this.a[this.h] = v;
    this.h = (this.h + 1) % this.cap;
    return old;
  }
  /** i = 0 is the oldest. */
  at(i: number): T {
    return this.a[(this.h + i) % this.cap] as T;
  }
  toArray(): T[] {
    const out = new Array<T>(this.size);
    for (let i = 0; i < this.size; i++) out[i] = this.at(i);
    return out;
  }
  clear() {
    this.a = new Array<T | undefined>(this.cap);
    this.h = this.size = 0;
  }
}

/** Bounded Map: inserting past `cap` drops the oldest key. */
function put<K, V>(m: Map<K, V>, k: K, v: V, cap: number) {
  m.delete(k);
  m.set(k, v);
  if (m.size > cap) m.delete(m.keys().next().value as K);
}

/** Retry/re-execution chain of one logical request. */
interface Chain {
  id: string;
  lines: string[];
  ids: string[];
  count: number;
  active: number;
  failed: boolean;
  end: number;
}

export interface Plan {
  method: string;
  url: string;
  endpoint: string;
  source: RequestTraceSource | undefined;
  expect: readonly RequestTraceExpectation[];
  /** Duplicate fingerprint, or null when not analysed. */
  fp: string | null;
  /** Retry key (exact request), or null when retries are off. */
  rk: string | null;
  mutation: boolean;
  long: boolean;
  slow: number;
  verySlow: number;
  pending: number;
  stormCounted: boolean;
  stormLimit: number;
}

export interface Live {
  id: string;
  plan: Plan;
  t0: number;
  startedAt: number;
  status?: number;
  responseUrl?: string;
  redirected?: boolean;
  up?: number;
  down?: number;
  total?: number;
  sent: boolean;
  events: number;
  response: boolean;
  attempt: number;
  chain?: Chain;
  evidence?: RetryEvidence;
  reexec: boolean;
  flagged: boolean;
  diags: RequestDiagnostic[];
}

interface Agg {
  count: number;
  success: number;
  errors: number;
  cancelled: number;
  sum: number;
  n: number;
  max: number;
  consec: number;
  failIds: string[];
}

export interface SourceAgg extends Agg {
  source: RequestTraceSource | undefined;
}

const newAgg = (): Agg => ({ count: 0, success: 0, errors: 0, cancelled: 0, sum: 0, n: 0, max: 0, consec: 0, failIds: [] });
const OTHER = '(other)';
type Finished = FinishedRequestTrace['status'];

/**
 * Internal engine: one per application (root environment injector), so SSR
 * renders never share state. Every entry point is guarded: a failure inside the
 * engine is counted and never reaches the application.
 */
@Injectable({ providedIn: 'root' })
export class RequestTraceEngine {
  readonly cfg: Resolved;
  /** Plain flag for the hot path, so no signal is read inside a reactive context. */
  on: boolean;
  readonly enabledSig = signal(false);
  /** Bumped on trace start/end and on diagnostics; drives the service's computed signals. */
  readonly ver = signal(0);
  readonly traces$ = new Subject<FinishedRequestTrace>();
  readonly diagnostics$ = new Subject<RequestDiagnostic>();

  readonly history: Ring<FinishedRequestTrace>;
  readonly byId = new Map<string, FinishedRequestTrace>();
  readonly active = new Map<string, Live>();
  readonly diags: Ring<RequestDiagnostic>;
  readonly endpoints = new Map<string, Agg>();
  readonly sources = new Map<string, SourceAgg>();

  since = Date.now();
  counts = { total: 0, success: 0, failed: 0, cancelled: 0, incomplete: 0, untraced: 0, dup: 0, storms: 0, retries: 0, suppressed: 0, internal: 0 };
  dur = { sum: 0, n: 0, min: Infinity, max: 0 };
  maxConcurrency = 0;

  private readonly reporters: RequestTraceReporter[] = [];
  private readonly dup = new Map<string, { t: number; id: string; src: string; re: boolean }[]>();
  private readonly storm: Ring<{ t: number; ep: string; id: string }>;
  private readonly sameReq = new WeakMap<HttpRequest<unknown>, Chain>();
  private readonly groups = new Map<string, Chain>();
  private readonly fails = new Map<string, Chain>();
  private readonly cool = new Map<string, number>();
  private readonly noted = new Set<string>();
  private readonly seq = Math.random().toString(36).slice(2, 6);
  private readonly anchorEpoch = Date.now();
  private readonly anchorMono = clock();
  private n = 0;
  private reporting = false;
  private destroyed = false;

  constructor() {
    const server = isPlatformServer(inject(PLATFORM_ID));
    this.cfg = resolveConfig(inject(REQUEST_TRACE_CONFIG, { optional: true }) ?? {}, isDevMode(), server);
    this.on = this.cfg.enabled;
    this.enabledSig.set(this.on);
    this.history = new Ring(this.cfg.historyLimit);
    this.diags = new Ring(this.cfg.diagnosticLimit);
    const s = this.cfg.storm;
    this.storm = new Ring(Math.min(10_000, Math.max(64, 2 * Math.max(s.threshold, ...s.endpoints.map((e) => e.threshold)))));
    if (this.cfg.console.enabled && this.cfg.allowed) this.reporters.push(consoleReporter(this.cfg.console));
    this.reporters.push(...(inject(REQUEST_TRACE_REPORTERS, { optional: true }) ?? []));
    for (const w of this.cfg.warnings) this.warn(`Configuration: ${w}`);
    inject(DestroyRef).onDestroy(() => this.destroy());
  }

  /** Monotonic time expressed as epoch milliseconds. */
  epoch(mono: number): number {
    return round(this.anchorEpoch + (mono - this.anchorMono));
  }

  setEnabled(on: boolean): boolean {
    this.on = on && this.cfg.allowed && !this.destroyed;
    this.enabledSig.set(this.on);
    return this.on;
  }

  /** Synchronous checks run once per interceptor call. Null means "do not trace". */
  plan(req: HttpRequest<unknown>): Plan | null {
    if (!this.on || this.reporting) return null;
    try {
      if (peek(req.context, SKIP_TRACE)) return null;
      const c = this.cfg;
      const method = req.method.toUpperCase();
      if (c.excludeMethods.includes(method)) return null;
      const raw = req.urlWithParams;
      if (c.include.length && !matches(c.include, raw)) return null;
      if (matches(c.exclude, raw)) return null;
      const rawSource = peek(req.context, TRACE_SOURCE) ?? undefined;
      if (c.filter && !c.filter(req, rawSource)) return null;
      const p = c.privacy;
      const source = sanitizeSource(rawSource, p.maxLabelLength);
      const url = sanitizeUrl(raw, p);
      const expect = source?.expect ?? [];
      const t = c.endpointThresholds.find((e) => matches([e.pattern], raw));
      const mutation = method !== 'GET' && method !== 'HEAD';
      const rk = c.retries || c.duplicates ? requestKey(method, raw, p) : null;
      let fp: string | null = null;
      if (c.duplicates && (!mutation || c.mutations) && !expect.includes('polling') && !expect.includes('duplicates')) {
        fp = rk;
        if (c.fingerprint) {
          try {
            const f = c.fingerprint(req);
            fp = typeof f === 'string' ? `c:${f}` : null;
          } catch {
            fp = null;
            this.warnOnce('fingerprint', 'The custom fingerprint function threw; duplicate analysis skipped for that request.');
          }
        }
      }
      const slow = t?.slowThreshold ?? c.slow;
      return {
        method,
        url,
        endpoint: source?.endpoint ?? source?.operation ?? `${method} ${url.split('?')[0]}`,
        source,
        expect,
        fp,
        rk: c.retries ? rk : null,
        mutation,
        long: expect.includes('long-running') || matches(c.longRunning, raw),
        slow,
        verySlow: Math.max(slow, t?.verySlowThreshold ?? c.verySlow),
        pending: t?.pendingThreshold ?? c.pending,
        stormCounted: c.storm.enabled && !matches(c.storm.exclude, raw),
        stormLimit: c.storm.endpoints.find((e) => matches([e.pattern], raw))?.threshold ?? 0,
      };
    } catch {
      this.warnOnce('filter', 'A request filter or sanitizer failed; the request is not traced (it is otherwise unaffected).');
      return null;
    }
  }

  /** Start of one execution (one subscription). Null when not traced. */
  begin(plan: Plan, req: HttpRequest<unknown>): Live | null {
    if (this.destroyed) return null;
    try {
      if (this.active.size >= this.cfg.maxActiveTraces) {
        this.counts.untraced++;
        this.emit('NRT015:active', rules.capacity('Active traces', this.cfg.maxActiveTraces));
        return null;
      }
      const t0 = clock();
      const live: Live = {
        id: `${this.seq}-${++this.n}`,
        plan,
        t0,
        startedAt: this.epoch(t0),
        sent: false,
        events: 0,
        response: false,
        attempt: 1,
        reexec: false,
        flagged: false,
        diags: [],
      };
      this.linkRetry(live, req, t0);
      this.active.set(live.id, live);
      this.counts.total++;
      if (this.active.size > this.maxConcurrency) this.maxConcurrency = this.active.size;
      this.analyzeStart(live, t0);
      this.bump();
      return live;
    } catch {
      this.internal();
      return null;
    }
  }

  event(l: Live, ev: HttpEvent<unknown>): void {
    try {
      l.events++;
      switch (ev.type) {
        case HttpEventType.Sent:
          l.sent = true;
          break;
        case HttpEventType.UploadProgress:
          if (this.cfg.progress) l.up = ev.loaded;
          break;
        case HttpEventType.DownloadProgress:
          if (this.cfg.progress) {
            l.down = ev.loaded;
            if (ev.total !== undefined) l.total = ev.total;
          }
          break;
        case HttpEventType.ResponseHeader:
        case HttpEventType.Response: {
          l.status = ev.status;
          if (ev.url) l.responseUrl = sanitizeUrl(ev.url, this.cfg.privacy);
          if (ev.type === HttpEventType.Response) {
            l.response = true;
            const r = (ev as { redirected?: unknown }).redirected;
            if (typeof r === 'boolean') l.redirected = r;
            else if (l.responseUrl && path(l.responseUrl) !== path(l.plan.url)) l.redirected = true;
          }
        }
      }
    } catch {
      this.internal();
    }
  }

  /** Finalizes an execution at most once. */
  end(l: Live, status: Finished, err?: unknown, destroyed = false): void {
    if (!this.active.delete(l.id)) return;
    try {
      const t1 = clock();
      const ms = round(t1 - l.t0);
      const error = status === 'error' ? sanitizeError(err, this.cfg.privacy) : undefined;
      this.analyzeEnd(l, status, ms, t1, error, destroyed);
      const trace = this.freeze(l, status, ms, error);
      const evicted = this.history.push(trace);
      if (evicted) this.byId.delete(evicted.id);
      this.byId.set(trace.id, trace);
      this.bump();
      this.traces$.next(trace);
      this.call((r) => r.report(trace));
    } catch {
      this.internal();
    }
  }

  /** NRT007 for executions pending past their threshold. Runs on demand and at each start; no timers. */
  scanPending(now = clock()): void {
    for (const l of this.active.values()) {
      const ms = now - l.t0;
      if (!l.flagged && !l.plan.long && ms >= l.plan.pending) {
        l.flagged = true;
        this.emit(`NRT007:${l.id}`, rules.pending(l.plan.endpoint, l.id, ms, rules.describeSource(l.plan.source)), l);
      }
    }
  }

  snapshot(l: Live, now = clock()): PendingRequestTrace {
    return Object.freeze({ ...this.base(l), status: 'pending', elapsedMs: round(now - l.t0) });
  }

  clearHistory(): void {
    this.history.clear();
    this.byId.clear();
    this.endpoints.clear();
    this.sources.clear();
    this.dup.clear();
    this.storm.clear();
    this.groups.clear();
    this.fails.clear();
    this.noted.clear();
    this.since = Date.now();
    for (const k of Object.keys(this.counts) as (keyof typeof this.counts)[]) this.counts[k] = 0;
    this.dur = { sum: 0, n: 0, min: Infinity, max: 0 };
    this.maxConcurrency = this.active.size;
    this.bump();
  }

  clearDiagnostics(): void {
    this.diags.clear();
    this.cool.clear();
    this.bump();
  }

  /** Called when the same HttpRequest is already being dispatched by an outer tracing interceptor. */
  duplicateRegistration(): void {
    this.warnOnce(
      'dup-reg',
      'requestTraceInterceptor runs more than once for the same request (registered in a parent and a child HttpClient?). Only the outer registration traces it.',
    );
  }

  /** Records an execution whose interceptor chain threw synchronously. */
  syncError(plan: Plan, req: HttpRequest<unknown>, e: unknown): void {
    const l = this.begin(plan, req);
    if (l) this.end(l, 'error', e);
  }

  // ---------------------------------------------------------------- analysis

  private linkRetry(l: Live, req: HttpRequest<unknown>, now: number) {
    const rk = l.plan.rk;
    if (!rk) return;
    const c = this.cfg;
    const isRetry = (ch: Chain | undefined) => !!ch && ch.failed && ch.active === 0 && now - ch.end <= c.retryWindow;
    const g = l.plan.source?.retryGroup;
    const prev = this.sameReq.get(req);
    let chain: Chain | undefined;
    if (g && isRetry(this.groups.get(g))) {
      chain = this.groups.get(g);
      l.evidence = 'explicit';
    } else if (isRetry(prev)) {
      chain = prev;
      l.evidence = 'same-request';
    } else if (isRetry(this.fails.get(rk))) {
      chain = this.fails.get(rk);
      l.evidence = 'similar';
    }
    if (!chain) {
      l.reexec = !!prev;
      chain = { id: g ?? l.id, lines: [], ids: [], count: 0, active: 0, failed: false, end: 0 };
    }
    chain.count++;
    chain.active++;
    l.attempt = l.evidence ? chain.count : 1;
    l.chain = chain;
    if (l.attempt === 2) this.counts.retries++;
    if (g) put(this.groups, g, chain, 200);
    this.sameReq.set(req, chain);
  }

  private analyzeStart(l: Live, now: number) {
    const c = this.cfg;
    const p = l.plan;
    const src = rules.describeSource(p.source);
    // A recognised retry is not a duplicate.
    if (p.fp && !l.evidence) {
      let w = this.dup.get(p.fp);
      if (!w) put(this.dup, p.fp, (w = []), 500);
      while (w.length && now - w[0]!.t > c.dupWindow) w.shift();
      w.push({ t: now, id: l.id, src, re: l.reexec });
      if (w.length > c.dupThreshold * 4) w.shift();
      if (w.length >= c.dupThreshold) {
        if (w.length === c.dupThreshold) this.counts.dup++;
        this.emit(`dup:${p.fp}`, rules.duplicate(p.endpoint, w.map((x) => x.id), w.map((x) => x.src), c.dupWindow, w.filter((x) => x.re).length, p.mutation), l);
      }
    }
    if (p.stormCounted) {
      this.storm.push({ t: now, ep: p.endpoint, id: l.id });
      // Count first (cheap); build the per-endpoint breakdown only when a warning can be stored.
      let count = 0;
      let mine = 0;
      for (let i = this.storm.size - 1; i >= 0; i--) {
        const e = this.storm.at(i);
        if (now - e.t > c.storm.windowMs) break;
        count++;
        if (e.ep === p.endpoint) mine++;
      }
      if (count >= c.storm.threshold && !this.cooling('NRT002', now)) {
        const per = new Map<string, number>();
        const ids: string[] = [];
        for (let i = this.storm.size - count; i < this.storm.size; i++) {
          const e = this.storm.at(i);
          per.set(e.ep, (per.get(e.ep) ?? 0) + 1);
          ids.push(e.id);
        }
        let top = p.endpoint;
        for (const [ep, n] of per) if (n > per.get(top)!) top = ep;
        this.emit('NRT002', rules.storm(count, c.storm.windowMs, top, per.get(top)!, ids.slice(-50), undefined, count === this.storm.cap), l);
        this.counts.storms++;
      }
      const key = `NRT002:${p.endpoint}`;
      if (p.stormLimit && mine >= p.stormLimit && !this.cooling(key, now)) {
        this.emit(key, rules.storm(mine, c.storm.windowMs, p.endpoint, mine, [l.id], p.endpoint, count === this.storm.cap), l);
        this.counts.storms++;
      }
    }
    if (this.active.size > c.concurrency && !this.cooling('NRT008', now)) {
      const all = [...this.active.values()];
      this.emit('NRT008', rules.concurrency(all.length, c.concurrency, all.map((x) => x.id).slice(0, 50), [...new Set(all.map((x) => x.plan.endpoint))].slice(0, 10)), l);
    }
    if (c.unattributed && !p.source && !this.noted.has(p.endpoint)) {
      if (this.noted.size < 500) this.noted.add(p.endpoint);
      this.emit(`NRT010:${p.endpoint}`, rules.unattributed(p.endpoint, l.id), l);
    }
    this.scanPending(now);
  }

  private analyzeEnd(l: Live, status: Finished, ms: number, now: number, error: SanitizedRequestError | undefined, destroyed: boolean) {
    const c = this.cfg;
    const p = l.plan;
    const ep = p.endpoint;
    const src = rules.describeSource(p.source);
    const counts = this.counts;
    if (status === 'success') counts.success++;
    else if (status === 'error') counts.failed++;
    else if (status === 'cancelled') counts.cancelled++;
    else counts.incomplete++;
    const timed = status === 'success' || status === 'error';
    if (timed) {
      const d = this.dur;
      d.sum += ms;
      d.n++;
      if (ms < d.min) d.min = ms;
      if (ms > d.max) d.max = ms;
    }
    const agg = this.agg(this.endpoints, ep, newAgg, 'Endpoint statistics');
    const key = p.source ? `${p.source.component ?? ''}|${p.source.service ?? ''}|${p.source.method ?? ''}|${p.source.feature ?? ''}` : '';
    const sagg = this.agg(this.sources, key, () => ({ ...newAgg(), source: p.source }), 'Source statistics');
    for (const a of [agg, sagg]) {
      a.count++;
      if (status === 'success') a.success++;
      if (status === 'error') a.errors++;
      if (status === 'cancelled') a.cancelled++;
      if (timed) {
        a.sum += ms;
        a.n++;
        if (ms > a.max) a.max = ms;
      }
    }

    if (timed && !p.long && ms >= p.slow) {
      const very = ms >= p.verySlow;
      this.emit(`NRT003:${ep}`, rules.slow(ep, l.id, ms, very ? p.verySlow : p.slow, very, l.status ?? error?.status, src), l);
    }
    if (error) {
      this.emit(`err:${ep}:${error.kind}:${error.status ?? ''}`, rules.failed(ep, l.id, ms, error, src), l);
      agg.consec++;
      agg.failIds = [...agg.failIds, l.id].slice(-10);
      if (agg.consec >= c.failures) this.emit(`NRT009:${ep}`, rules.repeatedFailures(ep, agg.failIds, agg.consec), l);
    } else if (status === 'success') {
      agg.consec = 0;
      agg.failIds = [];
    }
    if (status === 'cancelled' && c.cancellation) {
      this.emit(`NRT004:${ep}`, rules.cancelled(ep, l.id, ms, src, p.expect.includes('cancellation')), l);
    }
    if (status === 'incomplete') this.emit(`NRT013:${ep}:${destroyed}`, rules.incomplete(ep, l.id, ms, destroyed), l);

    const ch = l.chain;
    if (ch) {
      ch.active--;
      ch.failed = status === 'error';
      ch.end = now;
      ch.lines = [...ch.lines, `Attempt ${l.attempt}: ${error ? (error.status ?? error.kind) : status} — ${Math.round(ms)} ms`].slice(-10);
      ch.ids = [...ch.ids, l.id].slice(-10);
      if (p.rk) {
        if (ch.failed) put(this.fails, p.rk, ch, 200);
        else this.fails.delete(p.rk);
      }
      if (l.evidence && status !== 'cancelled' && status !== 'incomplete') {
        const conf = l.evidence === 'explicit' ? 'confirmed' : l.evidence === 'same-request' ? 'inferred' : 'unknown';
        this.emit(`NRT005:${ch.id}:${l.attempt}`, rules.retry(ep, ch.ids, ch.lines, status === 'success' ? 'Success' : 'Failed', conf, l.attempt > c.maxRetries, p.expect.includes('retries')), l);
      }
    }
  }

  private agg<T extends Agg>(m: Map<string, T>, key: string, make: () => T, what: string): T {
    let a = m.get(key);
    if (!a) {
      if (m.size >= 200 && !m.has(OTHER)) this.emit(`NRT015:${what}`, rules.capacity(what, 200));
      if (m.size >= 200) key = OTHER;
      a = m.get(key);
      if (!a) m.set(key, (a = make()));
    }
    return a;
  }

  /** True while an identical global diagnostic is in its cooldown (counted as suppressed). */
  private cooling(key: string, now: number): boolean {
    const last = this.cool.get(key);
    const on = this.cfg.cooldown > 0 && last !== undefined && now - last < this.cfg.cooldown;
    if (on) this.counts.suppressed++;
    return on;
  }

  /**
   * Attaches the diagnostic to its owner trace; stores and reports it unless an
   * identical key fired within the cooldown.
   */
  private emit(key: string, d: DiagnosticDraft, owner?: Live): { diag: RequestDiagnostic; stored: boolean } {
    const diag: RequestDiagnostic = Object.freeze({ ...d, timestamp: Date.now() });
    if (owner) owner.diags.push(diag);
    for (const id of d.traceIds) {
      const l = this.active.get(id);
      if (l && l !== owner) l.diags.push(diag);
    }
    const now = clock();
    if (this.cooling(key, now)) return { diag, stored: false };
    put(this.cool, key, now, 1000);
    this.diags.push(diag);
    this.diagnostics$.next(diag);
    this.call((r) => r.diagnostic?.(diag));
    return { diag, stored: true };
  }

  private call(fn: (r: RequestTraceReporter) => void) {
    const prev = this.reporting;
    this.reporting = true;
    try {
      for (const r of this.reporters) {
        try {
          fn(r);
        } catch {
          this.warnOnce(`reporter:${this.reporters.indexOf(r)}`, 'A reporter threw; the error was isolated and the request is unaffected.');
        }
      }
    } finally {
      this.reporting = prev;
    }
  }

  private base(l: Live) {
    const out: Record<string, unknown> = {
      schemaVersion: TRACE_SCHEMA_VERSION,
      id: l.id,
      method: l.plan.method,
      url: l.plan.url,
      endpoint: l.plan.endpoint,
      attributed: !!l.plan.source,
      startedAt: l.startedAt,
      sentEventObserved: l.sent,
      eventCount: l.events,
      attempt: l.attempt,
      diagnostics: Object.freeze([...l.diags]),
    };
    const opt: [string, unknown][] = [
      ['source', l.plan.source], ['responseStatus', l.status], ['responseUrl', l.responseUrl], ['redirected', l.redirected],
      ['uploadedBytes', l.up], ['downloadedBytes', l.down], ['totalBytes', l.total],
      ['retryGroupId', l.evidence ? l.chain?.id : undefined], ['retryEvidence', l.evidence],
    ];
    for (const [k, v] of opt) if (v !== undefined) out[k] = v;
    return out as Omit<PendingRequestTrace, 'status' | 'elapsedMs'>;
  }

  private freeze(l: Live, status: Finished, ms: number, error: SanitizedRequestError | undefined): FinishedRequestTrace {
    const t = { ...this.base(l), status, endedAt: round(l.startedAt + ms), durationMs: ms, ...(error ? { error } : {}) };
    return Object.freeze(t) as FinishedRequestTrace;
  }

  private bump() {
    try {
      this.ver.update((v) => v + 1);
    } catch {
      // A signal write inside a computed() is rejected by Angular; the next update catches up.
    }
  }

  private destroy() {
    for (const l of [...this.active.values()]) this.end(l, 'incomplete', undefined, true);
    this.destroyed = true;
    this.setEnabled(false);
    this.traces$.complete();
    this.diagnostics$.complete();
  }

  private internal() {
    this.counts.internal++;
    this.warnOnce('internal', 'An internal diagnostic error was isolated; requests are unaffected.');
  }

  private warnOnce(key: string, msg: string) {
    if (this.noted.has(`!${key}`)) return;
    this.noted.add(`!${key}`);
    this.warn(msg);
  }

  private warn(msg: string) {
    if (this.cfg.console.enabled && this.cfg.allowed) console.warn(`[RequestTrace] ${msg}`);
  }
}

const path = (u: string) => u.replace(/^[a-z][a-z\d+.-]*:\/\/[^/]*/i, '').split('?')[0];
