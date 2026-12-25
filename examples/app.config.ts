import { provideHttpClient, withFetch, withInterceptors, type HttpInterceptorFn } from '@angular/common/http';
import { provideZonelessChangeDetection, type ApplicationConfig } from '@angular/core';
import { provideRequestTrace, requestTraceInterceptor } from 'wisen-ngrequesttrace';
import { failureReporter } from './reporters';

const authInterceptor: HttpInterceptorFn = (req, next) => next(req);

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    // Tracing first: it sees what the application sees, including inner retries and caches.
    provideHttpClient(withFetch(), withInterceptors([requestTraceInterceptor, authInterceptor])),
    provideRequestTrace({
      slowRequestThreshold: 1000,
      endpointThresholds: [{ pattern: '/api/reports', slowThreshold: 5000, pendingThreshold: 60_000 }],
      longRunningUrls: ['/api/events/stream'],
      excludeUrls: ['/api/health'],
      stormDetection: { threshold: 20, windowMs: 1000, endpoints: [{ pattern: '/api/notifications', threshold: 5 }] },
      privacy: { redactKeys: ['ssn'], urlSanitizer: (_raw, s) => s.replace(/\/tenants\/[^/]+/, '/tenants/:tenant') },
      console: { level: 'warning', collapsed: true },
    }),
    failureReporter,
  ],
};
