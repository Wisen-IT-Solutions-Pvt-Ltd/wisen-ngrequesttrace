import { DecimalPipe, JsonPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Subject, switchMap } from 'rxjs';
import { RequestTraceService, formatWaterfall } from 'wisen-ngrequesttrace';
import { reported } from './app.config';
import { CustomerService, MiscService, ProductService } from './services';
import { ShortLivedComponent } from './widgets';

interface Scenario {
  readonly n: number;
  readonly title: string;
  readonly run: () => void;
}

@Component({
  selector: 'pg-root',
  imports: [DecimalPipe, JsonPipe, ShortLivedComponent],
  templateUrl: './app.html',
})
export class App {
  readonly trace = inject(RequestTraceService);
  private readonly customers = inject(CustomerService);
  private readonly products = inject(ProductService);
  private readonly misc = inject(MiscService);
  private readonly terms = new Subject<string>();

  readonly reported = reported;
  readonly showWidget = signal(false);
  readonly exported = signal('');
  readonly stats = this.trace.statistics;
  readonly recent = computed(() => [...this.trace.history()].reverse().slice(0, 25));
  readonly endpoints = computed(() => (this.trace.history(), this.trace.getEndpointStatistics().slice(0, 8)));
  readonly sources = computed(() => (this.trace.history(), this.trace.getSourceStatistics('source')));
  readonly diagnostics = computed(() => [...this.trace.diagnostics()].reverse().slice(0, 20));
  readonly waterfall = computed(() => this.trace.waterfall({ limit: 12 }));
  readonly waterfallText = computed(() => formatWaterfall(this.waterfall(), 36));

  readonly scenarios: readonly Scenario[] = [
    { n: 1, title: 'Successful GET', run: () => this.customers.getCustomers({ component: 'ScenarioPanel' }).subscribe() },
    { n: 2, title: 'Successful POST', run: () => this.customers.createOrder({ item: 'pen' }).subscribe() },
    { n: 3, title: 'Component + service attribution', run: () => this.customers.getCustomer(7, { component: 'CustomerDetailComponent' }).subscribe() },
    {
      n: 4,
      title: 'Multiple matching requests (3 components)',
      run: () => ['CustomerListComponent', 'CustomerDashboardComponent', 'CustomerSummaryComponent'].forEach((c) => this.customers.getCustomers({ component: c }).subscribe()),
    },
    {
      n: 5,
      title: 'Repeated subscriptions of one observable',
      run: () => {
        const once = this.customers.getCustomers({ component: 'DoubleAsyncPipeComponent' });
        once.subscribe();
        once.subscribe();
      },
    },
    { n: 6, title: 'Concurrent requests (boot waterfall)', run: () => this.misc.boot().forEach((r) => r.subscribe()) },
    { n: 7, title: 'Slow request (2.6 s report)', run: () => this.misc.report().subscribe() },
    { n: 8, title: 'HTTP errors (422, 403)', run: () => [this.customers.createInvalidOrder(), this.misc.forbidden()].forEach((r) => r.subscribe({ error: () => undefined })) },
    { n: 9, title: 'Retry sequence (503, 503, 200)', run: () => this.products.getProducts().subscribe() },
    {
      n: 10,
      title: 'switchMap cancellation (type-ahead)',
      run: () => ['a', 'an', 'ang', 'angular'].forEach((t, i) => setTimeout(() => this.terms.next(t), i * 60)),
    },
    {
      n: 11,
      title: 'Component destruction cancellation',
      run: () => {
        this.showWidget.set(true);
        setTimeout(() => this.showWidget.set(false), 300);
      },
    },
    { n: 12, title: 'Request storm (25 in a burst)', run: () => Array.from({ length: 25 }, () => this.misc.notifications().subscribe()) },
    { n: 13, title: 'Endpoint filtering (/api/health is excluded)', run: () => this.misc.health().subscribe() },
    { n: 14, title: 'Per-request exclusion (skipRequestTrace)', run: () => this.misc.ping().subscribe() },
    { n: 15, title: 'Privacy-safe diagnostics (token in URL)', run: () => this.misc.secret().subscribe() },
    { n: 16, title: 'Synthetic cached response', run: () => [0, 400].forEach((d) => setTimeout(() => this.customers.getCached().subscribe(), d)) },
    {
      n: 17,
      title: 'Pending request tracking (5 s report)',
      run: () => {
        this.misc.report(5000).subscribe();
        setTimeout(() => this.trace.analyzePending(), 3500);
      },
    },
    { n: 18, title: 'JSON export', run: () => this.exported.set(this.trace.exportJSON({ pretty: true })) },
    { n: 19, title: 'Toggle diagnostics on/off', run: () => (this.trace.enabled() ? this.trace.disable() : this.trace.enable()) },
    { n: 20, title: 'Custom reporter (failed requests)', run: () => this.misc.offline().subscribe({ error: () => undefined }) },
  ];

  constructor() {
    this.terms.pipe(switchMap((q) => this.products.search(q))).subscribe();
  }

  runAll(): void {
    this.scenarios.filter((s) => s.n !== 18 && s.n !== 19).forEach((s, i) => setTimeout(() => s.run(), i * 150));
  }

  clear(): void {
    this.trace.clearHistory();
    this.trace.clearDiagnostics();
    this.exported.set('');
  }

  label(t: { source?: { component?: string; service?: string; method?: string } }): string {
    const s = t.source;
    if (!s) return 'Unknown';
    return [s.component, s.service && (s.method ? `${s.service}.${s.method}` : s.service)].filter(Boolean).join(' › ') || 'Unknown';
  }

  /** Waterfall bar geometry as percentages of the span. */
  bar(e: { startMs: number; endMs?: number }) {
    const span = Math.max(this.waterfall().spanMs, 1);
    const left = (e.startMs / span) * 100;
    return { left: `${left}%`, width: `${Math.max(1, (((e.endMs ?? span) - e.startMs) / span) * 100)}%` };
  }
}
