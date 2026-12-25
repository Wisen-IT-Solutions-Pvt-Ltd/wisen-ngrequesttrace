import { inject } from '@angular/core';
import { withInterceptors, type HttpEvent, type HttpFeature, type HttpFeatureKind, type HttpInterceptorFn, type HttpRequest } from '@angular/common/http';
import { Observable } from 'rxjs';
import { RequestTraceEngine } from './engine';

/**
 * Requests currently being dispatched by a tracing interceptor further out in
 * the chain. The chain is invoked synchronously, so an entry exists only for the
 * duration of one `next()` call: nothing is retained.
 */
const dispatching = new WeakSet<HttpRequest<unknown>>();

/**
 * Functional interceptor that observes every HttpClient execution passing
 * through it. It never changes the request, the events, errors or completion,
 * and adds no subscriptions: each subscription of the returned observable is
 * exactly one subscription downstream, traced as one execution.
 */
export const requestTraceInterceptor: HttpInterceptorFn = (req, next) => {
  if (dispatching.has(req)) {
    inject(RequestTraceEngine).duplicateRegistration();
    return next(req);
  }
  const engine = inject(RequestTraceEngine);
  const plan = engine.plan(req);
  if (!plan) return next(req);

  // Call `next` now, exactly when a pass-through interceptor would, so later
  // interceptors run at the same time and in the same injection context.
  let downstream: Observable<HttpEvent<unknown>>;
  dispatching.add(req);
  try {
    downstream = next(req);
  } catch (e) {
    engine.syncError(plan, req, e);
    throw e;
  } finally {
    dispatching.delete(req);
  }

  return new Observable<HttpEvent<unknown>>((subscriber) => {
    const live = engine.begin(plan, req);
    if (!live) return downstream.subscribe(subscriber);
    let done = false;
    const inner = downstream.subscribe({
      next: (ev) => {
        engine.event(live, ev);
        subscriber.next(ev);
      },
      error: (e: unknown) => {
        done = true;
        engine.end(live, 'error', e);
        subscriber.error(e);
      },
      complete: () => {
        done = true;
        engine.end(live, live.response ? 'success' : 'incomplete');
        subscriber.complete();
      },
    });
    return () => {
      inner.unsubscribe();
      // Teardown after error or completion is not a cancellation. Neither is an
      // unsubscribe after the HttpResponse was delivered (take(1), firstValueFrom).
      if (!done) engine.end(live, live.response ? 'success' : 'cancelled');
    };
  });
};

/**
 * `provideHttpClient(withRequestTrace())`: the same as
 * `withInterceptors([requestTraceInterceptor])`, built only from public APIs.
 * Its position among the features sets the interceptor order.
 */
export function withRequestTrace(): HttpFeature<HttpFeatureKind.Interceptors> {
  return withInterceptors([requestTraceInterceptor]);
}
