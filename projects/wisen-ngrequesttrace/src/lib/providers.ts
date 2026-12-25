import { makeEnvironmentProviders, type EnvironmentProviders } from '@angular/core';
import { REQUEST_TRACE_CONFIG, REQUEST_TRACE_REPORTERS, type RequestTraceConfig } from './config';
import type { RequestTraceReporter } from './models';

/**
 * Configures request tracing for this application. Optional: without it the
 * defaults apply. Tracing still needs the interceptor, registered with
 * `withInterceptors([requestTraceInterceptor])` or `withRequestTrace()`.
 */
export function provideRequestTrace(config: RequestTraceConfig = {}): EnvironmentProviders {
  return makeEnvironmentProviders([{ provide: REQUEST_TRACE_CONFIG, useValue: config }]);
}

/**
 * Adds a reporter. Pass an object, or a factory that may call `inject()`.
 * Reporters receive only sanitized, frozen data; their exceptions are isolated.
 * Requests a reporter starts synchronously are not traced; mark asynchronous
 * ones with `skipRequestTrace()`.
 */
export function provideRequestTraceReporter(reporter: RequestTraceReporter | (() => RequestTraceReporter)): EnvironmentProviders {
  return makeEnvironmentProviders([
    typeof reporter === 'function'
      ? { provide: REQUEST_TRACE_REPORTERS, useFactory: reporter, multi: true }
      : { provide: REQUEST_TRACE_REPORTERS, useValue: reporter, multi: true },
  ]);
}
