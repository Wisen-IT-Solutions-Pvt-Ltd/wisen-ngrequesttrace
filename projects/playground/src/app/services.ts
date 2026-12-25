import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { retry } from 'rxjs';
import { createRequestTraceScope, skipRequestTrace, traceContext, type RequestTraceSource } from 'wisen-ngrequesttrace';

const customerTrace = createRequestTraceScope({ service: 'CustomerService', feature: 'Customers' });
const productTrace = createRequestTraceScope({ service: 'ProductService', feature: 'Catalog' });

@Injectable({ providedIn: 'root' })
export class CustomerService {
  private readonly http = inject(HttpClient);

  /** The caller passes its own attribution (component-to-service propagation). */
  getCustomers(caller?: RequestTraceSource, delay = 80) {
    return this.http.get<unknown[]>(`/api/customers?delay=${delay}`, { context: customerTrace.context({ ...caller, method: 'getCustomers' }) });
  }

  getCustomer(id: number, caller?: RequestTraceSource) {
    return this.http.get(`/api/customers/${id}`, { context: customerTrace.context({ ...caller, method: 'getCustomer', endpoint: 'GET /api/customers/:id' }) });
  }

  getCached() {
    return this.http.get('/api/customers/cached', { context: customerTrace.context({ method: 'getCached' }) });
  }

  createOrder(order: object) {
    return this.http.post('/api/orders', order, { context: customerTrace.context({ method: 'createOrder' }) });
  }

  createInvalidOrder() {
    return this.http.put('/api/orders', { qty: -1 }, { context: customerTrace.context({ method: 'createInvalidOrder' }) });
  }
}

@Injectable({ providedIn: 'root' })
export class ProductService {
  private readonly http = inject(HttpClient);

  /** Fails twice with 503, then succeeds: an explicit retry group makes the retries confirmed. */
  getProducts() {
    return this.http.get('/api/products', { context: productTrace.context({ method: 'getProducts', retryGroup: 'load-products' }) }).pipe(retry(2));
  }

  search(q: string) {
    return this.http.get('/api/search', { params: { q }, context: productTrace.context({ method: 'search', expect: ['cancellation'] }) });
  }
}

@Injectable({ providedIn: 'root' })
export class MiscService {
  private readonly http = inject(HttpClient);
  report(delay = 2600) {
    return this.http.get(`/api/reports?delay=${delay}`, { context: traceContext({ service: 'ReportService', method: 'generateReport' }) });
  }
  notifications() {
    return this.http.get('/api/notifications');
  }
  health() {
    return this.http.get('/api/health');
  }
  ping() {
    return this.http.get('/api/permissions', { context: skipRequestTrace() });
  }
  secret() {
    return this.http.get('/api/customers/42?access_token=abc123&page=2#frag', { context: traceContext({ component: 'PrivacyDemo', correlationId: 'user@example.com' }) });
  }
  offline() {
    return this.http.get('/api/offline');
  }
  forbidden() {
    return this.http.get('/api/forbidden', { context: traceContext({ component: 'AdminPanel' }) });
  }
  boot() {
    const ctx = traceContext({ correlationId: 'app-boot', feature: 'Startup' });
    return [this.http.get('/api/config?delay=120', { context: ctx }), this.http.get('/api/customers?delay=380', { context: ctx }), this.http.get('/api/permissions?delay=75', { context: ctx })];
  }
}
