# Request scopes

A scope is a frozen set of attribution defaults that you can reuse and derive from.

```typescript
const customerTrace = createRequestTraceScope({ service: 'CustomerService', feature: 'Customers' });

customerTrace.source;                                  // { service: 'CustomerService', feature: 'Customers' }
customerTrace.context({ method: 'getCustomers' });     // new HttpContext
customerTrace.context({ method: 'x' }, existingCtx);   // copies existingCtx, never mutates it
customerTrace.with({ method: 'x' });                   // merged metadata (plain object)
const admin = customerTrace.child({ component: 'AdminCustomerComponent' }); // parent unchanged
```

## Merging rules

Later values win for labels. `tags` and `expect` are combined without duplicates. The result is always a new frozen object; neither input is changed.

## Component-to-service propagation

There is no global "current component", because that state would leak between concurrent requests and SSR renders. Pass the component's metadata to the service explicitly:

```typescript
@Injectable({ providedIn: 'root' })
export class CustomerService {
  private readonly http = inject(HttpClient);
  getCustomers(caller?: RequestTraceSource) {
    return this.http.get<Customer[]>('/api/customers', { context: customerTrace.context({ ...caller, method: 'getCustomers' }) });
  }
}

@Component({ /* ... */ })
export class CustomerListComponent {
  private readonly trace = createRequestTraceScope({ component: 'CustomerListComponent' });
  readonly customers = toSignal(inject(CustomerService).getCustomers(this.trace.source));
}
```

Resulting source: `{ component: 'CustomerListComponent', service: 'CustomerService', feature: 'Customers', method: 'getCustomers' }`.

## Concurrency

Scopes hold no mutable state, so one scope can serve any number of concurrent requests; each request gets its own context. No decorators or compiler transforms are needed.
