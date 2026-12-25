// Incremental bundle size, measured the way a consumer sees it: a minimal
// standalone Angular app is built with the Angular CLI (AOT, production
// optimization) with and without the library, and the gzipped JavaScript is
// compared. The built package (dist/) is linked in under its real name.
//
// `target` is the design goal from the specification; `budget` is the enforced
// regression limit, set from the measured size. Both are gzip bytes.
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const dist = resolve('dist/wisen-ngrequesttrace');
if (!existsSync(join(dist, 'package.json'))) {
  console.error('Run `npm run build` first.');
  process.exit(1);
}

// Inside the workspace, so @angular/* resolve from the workspace node_modules.
const app = resolve('.size-consumer');
rmSync(app, { recursive: true, force: true });
mkdirSync(join(app, 'node_modules'), { recursive: true });
symlinkSync(dist, join(app, 'node_modules', 'wisen-ngrequesttrace'), 'junction');

const header = `import { Component, inject, provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
`;
const variants = {
  baseline: {
    imports: '',
    interceptors: '',
    providers: '',
    body: `this.http.get('/api/customers').subscribe();`,
    template: 'app',
  },
  core: {
    imports: `import { provideRequestTrace, requestTraceInterceptor } from 'wisen-ngrequesttrace';`,
    interceptors: 'requestTraceInterceptor',
    providers: 'provideRequestTrace({ slowRequestThreshold: 1000 }),',
    body: `this.http.get('/api/customers').subscribe();`,
    template: 'app',
  },
  attribution: {
    imports: `import { provideRequestTrace, requestTraceInterceptor, traceContext, createRequestTraceScope } from 'wisen-ngrequesttrace';
const scope = createRequestTraceScope({ service: 'CustomerService' });`,
    interceptors: 'requestTraceInterceptor',
    providers: 'provideRequestTrace({ slowRequestThreshold: 1000 }),',
    body: `this.http.get('/api/customers', { context: traceContext({ component: 'App' }) }).subscribe();
    this.http.get('/api/orders', { context: scope.context({ method: 'orders' }) }).subscribe();`,
    template: 'app',
  },
  service: {
    imports: `import { provideRequestTrace, requestTraceInterceptor, traceContext, RequestTraceService } from 'wisen-ngrequesttrace';`,
    interceptors: 'requestTraceInterceptor',
    providers: 'provideRequestTrace({ slowRequestThreshold: 1000 }),',
    body: `this.http.get('/api/customers', { context: traceContext({ component: 'App' }) }).subscribe();`,
    field: 'readonly trace = inject(RequestTraceService);',
    template: '{{ trace.statistics().total }} {{ trace.history().length }} {{ trace.diagnostics().length }}',
  },
  full: {
    imports: `import * as rt from 'wisen-ngrequesttrace';`,
    interceptors: 'rt.requestTraceInterceptor',
    providers: `rt.provideRequestTrace({ slowRequestThreshold: 1000 }), rt.provideRequestTraceReporter({ report: (t) => console.log(rt.formatTrace(t)) }),`,
    body: `const s = rt.createRequestTraceScope({ service: 'S' });
    this.http.get('/api/customers', { context: rt.traceContext({ component: 'App' }, rt.skipRequestTrace()) }).subscribe();
    this.http.get('/api/x', { context: s.child({ method: 'm' }).context() }).subscribe();
    console.log(this.trace.exportJSON(), rt.formatWaterfall(this.trace.waterfall()), this.trace.getEndpointStatistics(), this.trace.getSourceStatistics('component'),
      this.trace.getTraces({ status: 'error' }), this.trace.getPendingRequests(), this.trace.analyzePending(), this.trace.getDiagnostics(), this.trace.getTrace('x'), rt.withRequestTrace(), rt.TRACE_SCHEMA_VERSION);
    this.trace.diagnostics$.subscribe((d) => console.log(rt.formatDiagnostic(d)));
    this.trace.printSummary(); this.trace.clearHistory(); this.trace.clearDiagnostics(); this.trace.enable(); this.trace.disable();`,
    field: 'readonly trace = inject(rt.RequestTraceService);',
    template: '{{ trace.statistics().total }} {{ trace.latestTrace()?.id }} {{ trace.pendingRequests().length }} {{ trace.activeRequestCount() }} {{ trace.enabled() }}',
  },
};

const projects = {};
for (const [name, v] of Object.entries(variants)) {
  mkdirSync(join(app, name), { recursive: true });
  writeFileSync(
    join(app, name, 'main.ts'),
    `${header}${v.imports}

@Component({ selector: 'app-root', template: '${v.template}' })
class App {
  private readonly http = inject(HttpClient);
  ${v.field ?? ''}
  constructor() {
    ${v.body}
  }
}

bootstrapApplication(App, {
  providers: [provideZonelessChangeDetection(), provideHttpClient(withInterceptors([${v.interceptors}])), ${v.providers}],
}).catch((e) => console.error(e));
`,
  );
  writeFileSync(join(app, name, 'index.html'), '<!doctype html><html><head><title>c</title></head><body><app-root></app-root></body></html>');
  writeFileSync(
    join(app, `tsconfig.${name}.json`),
    JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ES2022', moduleResolution: 'bundler', strict: true, lib: ['ES2022', 'DOM'], skipLibCheck: true }, files: [`${name}/main.ts`] }),
  );
  projects[name] = {
    projectType: 'application',
    root: '',
    sourceRoot: name,
    architect: {
      build: {
        builder: '@angular/build:application',
        options: {
          outputPath: `dist/${name}`,
          index: `${name}/index.html`,
          browser: `${name}/main.ts`,
          tsConfig: `tsconfig.${name}.json`,
          optimization: true,
          outputHashing: 'none',
          extractLicenses: false,
          sourceMap: false,
        },
      },
    },
  };
}
writeFileSync(join(app, 'angular.json'), JSON.stringify({ version: 1, cli: { analytics: false }, projects }));
writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'size-consumer', private: true }));

const ng = resolve('node_modules/@angular/cli/bin/ng.js');
const gzip = (dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.js') && statSync(join(dir, f)).isFile())
    .reduce((n, f) => n + gzipSync(readFileSync(join(dir, f)), { level: 9 }).byteLength, 0);
const sizes = {};
for (const name of Object.keys(variants)) {
  execSync(`node "${ng}" build ${name}`, { cwd: app, stdio: 'pipe' });
  sizes[name] = gzip(join(app, 'dist', name, 'browser'));
}

const scenarios = [
  { scenario: 'core (provideRequestTrace + requestTraceInterceptor)', variant: 'core', target: 5 * 1024, budget: 12_288 },
  { scenario: 'core + traceContext + createRequestTraceScope', variant: 'attribution', budget: 12_544 },
  { scenario: 'core + RequestTraceService signals', variant: 'service', budget: 14_848 },
  { scenario: 'full public API', variant: 'full', target: 12 * 1024, budget: 15_360 },
];
const results = scenarios.map((s) => {
  const gz = sizes[s.variant] - sizes.baseline;
  return { scenario: s.scenario, incrementalGzip: gz, target: s.target ?? null, targetMet: s.target ? gz <= s.target : null, budget: s.budget, withinBudget: gz <= s.budget };
});
console.table(results);
mkdirSync('reports', { recursive: true });
writeFileSync(
  'reports/size.json',
  JSON.stringify({ measuredAt: new Date().toISOString(), method: 'Angular CLI production build of a minimal zoneless app, gzip -9 of all JS, minus the same app without the library', angular: JSON.parse(readFileSync('node_modules/@angular/core/package.json', 'utf8')).version, baselineGzip: sizes.baseline, results }, null, 2) + '\n',
);
rmSync(app, { recursive: true, force: true });
for (const r of results.filter((x) => x.targetMet === false)) console.warn(`Design target not met: ${r.scenario} is ${r.incrementalGzip} B gzip (target ${r.target} B).`);
const failed = results.filter((r) => !r.withinBudget);
if (failed.length) {
  console.error(`Size budget exceeded: ${failed.map((r) => r.scenario).join(', ')}`);
  process.exitCode = 1;
}
