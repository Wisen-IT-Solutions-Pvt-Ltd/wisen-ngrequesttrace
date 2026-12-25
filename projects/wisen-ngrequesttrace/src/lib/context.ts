import { HttpContext, HttpContextToken } from '@angular/common/http';
import type { RequestTraceSource } from './models';

/** Attribution metadata of a request. Read by the interceptor; never written by it. */
export const TRACE_SOURCE = new HttpContextToken<RequestTraceSource | null>(() => null);
/** Per-request opt-out. */
export const SKIP_TRACE = new HttpContextToken<boolean>(() => false);

/**
 * Reads a token without side effects. `HttpContext.get()` stores the default
 * value when the token is missing, which would modify the caller's context.
 */
export function peek<T>(ctx: HttpContext, token: HttpContextToken<T>): T | undefined {
  return ctx.has(token) ? ctx.get(token) : undefined;
}

/** Copies every token of `existing` into a new context, so shared contexts are never mutated. */
function copy(existing?: HttpContext): HttpContext {
  const ctx = new HttpContext();
  if (existing) for (const token of existing.keys()) ctx.set(token, existing.get(token));
  return ctx;
}

const union = <T>(a?: readonly T[], b?: readonly T[]): readonly T[] | undefined =>
  a || b ? Object.freeze([...new Set([...(a ?? []), ...(b ?? [])])]) : undefined;

/** Later values win for labels; `tags` and `expect` are combined. */
export function mergeSource(base: RequestTraceSource | null | undefined, extra: RequestTraceSource | null | undefined): RequestTraceSource {
  const out: Record<string, unknown> = { ...base, ...extra };
  const tags = union(base?.tags, extra?.tags);
  const expect = union(base?.expect, extra?.expect);
  if (tags) out['tags'] = tags;
  if (expect) out['expect'] = expect;
  return Object.freeze(out);
}

/**
 * Returns a new `HttpContext` carrying attribution metadata. When `existing` is
 * given, its tokens are copied (the original is not changed) and any attribution
 * it already carries is merged, with `source` taking precedence.
 *
 * ```ts
 * this.http.get('/api/customers', { context: traceContext({ component: 'CustomerListComponent', method: 'load' }) });
 * ```
 */
export function traceContext(source: RequestTraceSource, existing?: HttpContext): HttpContext {
  const ctx = copy(existing);
  return ctx.set(TRACE_SOURCE, mergeSource(existing && peek(existing, TRACE_SOURCE), source));
}

/** Returns a new `HttpContext` (copying `existing`) that excludes the request from tracing. */
export function skipRequestTrace(existing?: HttpContext): HttpContext {
  return copy(existing).set(SKIP_TRACE, true);
}

/** Immutable, reusable attribution defaults. */
export interface RequestTraceScope {
  readonly source: RequestTraceSource;
  /** A new context carrying this scope merged with `extra`. */
  context(extra?: RequestTraceSource, existing?: HttpContext): HttpContext;
  /** A derived scope; the parent is not changed. */
  child(extra: RequestTraceSource): RequestTraceScope;
  /** This scope merged with `extra`, as plain metadata (for passing into services). */
  with(extra?: RequestTraceSource): RequestTraceSource;
}

/**
 * Creates a reusable scope. No global "current component" state is kept, so
 * scopes are safe across concurrent requests and SSR renders.
 *
 * ```ts
 * const customerTrace = createRequestTraceScope({ service: 'CustomerService', feature: 'Customers' });
 * this.http.get('/api/customers', { context: customerTrace.context({ method: 'getCustomers' }) });
 * ```
 */
export function createRequestTraceScope(source: RequestTraceSource): RequestTraceScope {
  const base = mergeSource(null, source);
  return Object.freeze({
    source: base,
    context: (extra?: RequestTraceSource, existing?: HttpContext) => traceContext(mergeSource(base, extra), existing),
    child: (extra: RequestTraceSource) => createRequestTraceScope(mergeSource(base, extra)),
    with: (extra?: RequestTraceSource) => mergeSource(base, extra),
  });
}
