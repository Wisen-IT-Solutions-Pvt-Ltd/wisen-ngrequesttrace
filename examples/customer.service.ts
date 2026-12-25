import { HttpClient } from '@angular/common/http';
import { Component, Injectable, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { retry } from 'rxjs';
import { createRequestTraceScope, type RequestTraceSource } from 'wisen-ngrequesttrace';

interface Customer {
  id: number;
  name: string;
}

const customerTrace = createRequestTraceScope({ service: 'CustomerService', feature: 'Customers' });

@Injectable({ providedIn: 'root' })
export class CustomerService {
  private readonly http = inject(HttpClient);

  /** Callers pass their own attribution; the service adds its own. */
  getCustomers(caller?: RequestTraceSource) {
    return this.http.get<Customer[]>('/api/customers', { context: customerTrace.context({ ...caller, method: 'getCustomers' }) });
  }

  /** An endpoint template keeps statistics per endpoint, not per id. */
  getCustomer(id: number, caller?: RequestTraceSource) {
    return this.http.get<Customer>(`/api/customers/${id}`, {
      context: customerTrace.context({ ...caller, method: 'getCustomer', endpoint: 'GET /api/customers/:id' }),
    });
  }

  /** An explicit retry group makes the retries "confirmed" in NRT005. */
  getCustomersWithRetry() {
    return this.http
      .get<Customer[]>('/api/customers', { context: customerTrace.context({ method: 'getCustomersWithRetry', retryGroup: 'load-customers' }) })
      .pipe(retry({ count: 2, delay: 300 }));
  }
}

const listTrace = createRequestTraceScope({ component: 'CustomerListComponent' });

@Component({
  selector: 'app-customer-list',
  template: `
    @for (c of customers() ?? []; track c.id) {
      <p>{{ c.name }}</p>
    }
  `,
})
export class CustomerListComponent {
  readonly customers = toSignal(inject(CustomerService).getCustomers(listTrace.source));
}
