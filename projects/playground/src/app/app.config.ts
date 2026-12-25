import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideZonelessChangeDetection, signal, type ApplicationConfig } from '@angular/core';
import { provideRequestTrace, provideRequestTraceReporter, requestTraceInterceptor, type FinishedRequestTrace } from 'wisen-ngrequesttrace';
import { demoCache, mockBackend } from './backend';

/** Filled by the custom reporter registered below (scenario 20). */
export const reported = signal<readonly FinishedRequestTrace[]>([]);

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    // Order: tracing first, so it also sees cached (synthetic) answers; the mock backend last.
    provideHttpClient(withInterceptors([requestTraceInterceptor, demoCache, mockBackend])),
    provideRequestTrace({
      slowRequestThreshold: 1000,
      verySlowRequestThreshold: 4000,
      pendingThreshold: 3000,
      detectDuplicates: true,
      duplicateWindowMs: 500,
      historyLimit: 100,
      excludeUrls: ['/api/health'],
      endpointThresholds: [{ pattern: '/api/customers', slowThreshold: 500 }],
      stormDetection: { threshold: 15, windowMs: 1000 },
      console: { level: 'warning', collapsed: true },
    }),
    provideRequestTraceReporter({
      report: (t) => {
        if (t.status === 'error') reported.update((list) => [...list.slice(-19), t]);
      },
    }),
  ],
};
