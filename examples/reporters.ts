import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { provideRequestTraceReporter, skipRequestTrace, type FinishedRequestTrace } from 'wisen-ngrequesttrace';

/**
 * Forwards failed requests to your own endpoint in batches. The data is already
 * sanitized; skipRequestTrace() keeps the reporter's own requests out of the traces.
 */
export const failureReporter = provideRequestTraceReporter(() => {
  const http = inject(HttpClient);
  const batch: FinishedRequestTrace[] = [];
  return {
    report(trace) {
      if (trace.status !== 'error') return;
      batch.push(trace);
      if (batch.length >= 10) http.post('/internal/http-failures', batch.splice(0), { context: skipRequestTrace() }).subscribe();
    },
  };
});
