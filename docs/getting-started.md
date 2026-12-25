# Getting started

## 1. Install

```bash
npm install wisen-ngrequesttrace
```

Angular 20, 21 or 22 and RxJS 7.4+ are peer dependencies.

## 2. Register the interceptor

```typescript
// app.config.ts
import { ApplicationConfig, provideZonelessChangeDetection } from '@angular/core';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideRequestTrace, requestTraceInterceptor } from 'wisen-ngrequesttrace';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideHttpClient(withFetch(), withInterceptors([requestTraceInterceptor, authInterceptor])),
    provideRequestTrace({ slowRequestThreshold: 1000 }),
  ],
};
```

Register `requestTraceInterceptor` first so it sees what your application sees; see [request attribution](request-attribution.md#interceptor-order). `provideHttpClient(withRequestTrace())` is equivalent.

## 3. Open the browser console

Warnings and errors print as collapsed groups, for example `[RequestTrace] WARNING — NRT001 Possible duplicate requests`. To see every request, use `provideRequestTrace({ console: { logTraces: true, level: 'info' } })`.

## 4. Attribute requests

```typescript
const customerTrace = createRequestTraceScope({ service: 'CustomerService', feature: 'Customers' });

getCustomers(caller?: RequestTraceSource) {
  return this.http.get('/api/customers', { context: customerTrace.context({ ...caller, method: 'getCustomers' }) });
}
```

## 5. Build a debugging view (optional)

```typescript
@Component({
  selector: 'app-http-debug',
  template: `
    <p>{{ trace.statistics().total }} requests, {{ trace.activeRequestCount() }} active, {{ trace.statistics().failed }} failed</p>
    @for (d of trace.diagnostics(); track $index) { <p>{{ d.code }} {{ d.title }}: {{ d.message }}</p> }
  `,
})
export class HttpDebugComponent {
  readonly trace = inject(RequestTraceService);
}
```

## 6. Production

Tracing is off in production builds (`isDevMode() === false`) unless you set `productionEnabled: true`. `enable()` returns `false` there.

Next: [configuration](configuration.md), [diagnostic codes](diagnostic-codes.md).
