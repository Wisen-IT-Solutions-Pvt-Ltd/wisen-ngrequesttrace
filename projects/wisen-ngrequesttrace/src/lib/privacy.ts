import { HttpErrorResponse } from '@angular/common/http';
import type { Resolved } from './config';
import type { RequestTraceExpectation, RequestTraceSource, SanitizedRequestError } from './models';

type Privacy = Resolved['privacy'];

export const UNAVAILABLE = '[unavailable]';
const REDACTED = '[redacted]';

// Short keys must match exactly; longer ones match as a substring of the
// normalized key (lower case, without - and _), so `X-Api-Key` and `accessToken` match.
const norm = (k: string) => k.toLowerCase().replace(/[-_\s]/g, '');
const BUILT_IN_KEYS = [
  'password', 'passwd', 'pwd', 'token', 'secret', 'apikey', 'authorization', 'auth',
  'session', 'sid', 'signature', 'sig', 'credential', 'jwt', 'otp', 'code', 'key', 'cookie', 'pin',
].map(norm);
// Normalized once per configured list, not on every call.
const extraKeys = new WeakMap<readonly string[], string[]>();
function keyList(extra: readonly string[]): readonly string[] {
  if (!extra.length) return BUILT_IN_KEYS;
  let list = extraKeys.get(extra);
  if (!list) extraKeys.set(extra, (list = [...BUILT_IN_KEYS, ...extra.map(norm).filter(Boolean)]));
  return list;
}

export function isSensitiveKey(key: string, extra: readonly string[]): boolean {
  const k = norm(safeDecode(key));
  for (const s of keyList(extra)) if (s.length <= 4 ? k === s : k.includes(s)) return true;
  return false;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JWT = /^eyJ[\w-]+\.[\w-]+/;
const EMAIL = /[^\s@/]+@[^\s@/]+\.[^\s@/]+/;

// Opaque token: long, URL-safe characters, letters mixed with several digits.
function looksSecret(v: string, minLen = 24, minDigits = 4): boolean {
  return (
    JWT.test(v) ||
    EMAIL.test(v) ||
    (v.length >= minLen && /^[\w\-+=.~]+$/.test(v) && /[a-z]/i.test(v) && (v.match(/\d/g)?.length ?? 0) >= minDigits)
  );
}

function safeDecode(v: string): string {
  if (!v.includes('%')) return v;
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

function segment(raw: string, afterSensitive: boolean, p: Privacy): string {
  if (!raw) return raw;
  const v = safeDecode(raw);
  if (afterSensitive) return ':redacted';
  if (EMAIL.test(v)) return ':email';
  if (JWT.test(v)) return ':token';
  if (!p.redactPathParameters) return raw;
  if (/^\d+$/.test(v)) return ':id';
  if (UUID.test(v)) return ':uuid';
  if (/^[0-9a-f]{16,}$/i.test(v)) return ':hash';
  if (looksSecret(v)) return ':token';
  return raw;
}

function params(q: string, p: Privacy): string {
  return q
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf('=');
      const k = i < 0 ? pair : pair.slice(0, i);
      if (i < 0) return looksSecret(safeDecode(k)) ? '*' : k;
      if (!p.includeQueryParams) return `${k}=*`;
      const v = pair.slice(i + 1);
      return isSensitiveKey(k, p.redactKeys) || looksSecret(safeDecode(v)) ? `${k}=${REDACTED}` : `${k}=${v}`;
    })
    .join('&');
}

/** The built-in sanitizer: credentials and fragments removed, query values removed, ids redacted. */
export function defaultSanitizeUrl(raw: string, p: Privacy): string {
  let url = raw.trim();
  let fragment = '';
  const h = url.indexOf('#');
  if (h >= 0) {
    fragment = url.slice(h + 1);
    url = url.slice(0, h);
  }
  let query = '';
  const q = url.indexOf('?');
  if (q >= 0) {
    query = url.slice(q + 1);
    url = url.slice(0, q);
  }
  let origin = '';
  const m = /^([a-z][a-z\d+.-]*:)?\/\/([^/]*)/i.exec(url);
  if (m) {
    origin = `${m[1] ?? ''}//${m[2]!.slice(m[2]!.lastIndexOf('@') + 1)}`;
    url = url.slice(m[0].length);
  }
  let prev = false;
  const path = url
    .split('/')
    .map((s) => {
      const out = segment(s, prev, p);
      prev = s.length > 0 && isSensitiveKey(s, p.redactKeys);
      return out;
    })
    .join('/');
  const qs = query ? params(query, p) : '';
  const frag = p.includeFragments && fragment ? (fragment.includes('=') ? params(fragment, p) : looksSecret(fragment) ? REDACTED : fragment) : '';
  return origin + path + (qs ? `?${qs}` : '') + (frag ? `#${frag}` : '');
}

const clip = (v: string, max: number) => (v.length > max ? `${v.slice(0, max - 1)}…` : v);
// eslint-disable-next-line no-control-regex
const clean = (v: string) => v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Sanitizes a URL for storage. Any failure, or a non-string result, fails closed. */
export function sanitizeUrl(raw: string, p: Privacy): string {
  try {
    let out = defaultSanitizeUrl(raw, p);
    if (p.urlSanitizer) {
      const custom: unknown = p.urlSanitizer(raw, out);
      if (typeof custom !== 'string') return UNAVAILABLE;
      out = custom;
    }
    return clip(clean(out), 2048);
  } catch {
    return UNAVAILABLE;
  }
}

/** Sanitizes a developer-supplied label: control characters removed, secrets redacted, length capped. */
export function sanitizeLabel(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = clean(v);
  if (!s) return undefined;
  return !s.includes(' ') && looksSecret(s, 32, 6) ? REDACTED : clip(s, max);
}

const LABEL_KEYS = ['component', 'service', 'method', 'operation', 'feature', 'endpoint', 'correlationId', 'retryGroup'] as const;
const EXPECT: readonly RequestTraceExpectation[] = ['polling', 'duplicates', 'long-running', 'cancellation', 'retries'];

/** Copies only known keys, sanitized. Returns undefined when nothing remains. */
export function sanitizeSource(src: RequestTraceSource | null | undefined, max: number): RequestTraceSource | undefined {
  if (!src || typeof src !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const k of LABEL_KEYS) {
    const v = sanitizeLabel(src[k], max);
    if (v) out[k] = v;
  }
  if (Array.isArray(src.tags)) {
    const tags = [...new Set(src.tags.map((t) => sanitizeLabel(t, 40)).filter((t): t is string => !!t))].slice(0, 10);
    if (tags.length) out['tags'] = Object.freeze(tags);
  }
  if (Array.isArray(src.expect)) {
    const ex = EXPECT.filter((e) => src.expect!.includes(e));
    if (ex.length) out['expect'] = Object.freeze(ex);
  }
  return Object.keys(out).length ? (Object.freeze(out)) : undefined;
}

/** Reduces an error to a safe summary. Raw payloads and objects are never kept. */
export function sanitizeError(e: unknown, p: Privacy): SanitizedRequestError {
  let out: { -readonly [K in keyof SanitizedRequestError]: SanitizedRequestError[K] };
  if (e instanceof HttpErrorResponse) {
    const s = e.status;
    const inner = e.error as { type?: unknown; error?: unknown } | null;
    out =
      s >= 400
        ? { kind: 'http', confidence: 'confirmed' }
        : s === 0
          ? inner?.type === 'timeout'
            ? { kind: 'timeout', confidence: 'inferred' }
            : { kind: 'transport', confidence: 'inferred' }
          : s >= 200 && s < 300
            ? { kind: 'parse', confidence: inner?.error instanceof SyntaxError ? 'confirmed' : 'inferred' }
            : { kind: 'unknown', confidence: 'unknown' };
    out.status = s;
    const st = sanitizeLabel(e.statusText, 80);
    if (st && st !== 'Unknown Error') out.statusText = st;
  } else if (e instanceof Error) {
    out = e.name === 'TimeoutError' ? { kind: 'timeout', confidence: 'inferred' } : { kind: 'interceptor', confidence: 'unknown' };
  } else {
    out = { kind: 'unknown', confidence: 'unknown' };
  }
  const err = e as { name?: unknown; message?: unknown; stack?: unknown } | null;
  const name = sanitizeLabel(err?.name, 60);
  if (name) out.name = name;
  if (p.includeErrorMessages && typeof err?.message === 'string') {
    out.message = clip(clean(err.message.replace(/\?[^\s:]*/g, '?[redacted]')), 300);
  }
  if (p.includeErrorStack && typeof err?.stack === 'string') out.stack = clip(err.stack, 2000);
  return Object.freeze(out);
}

/** FNV-1a, 32-bit, base 36. Used for short-lived in-memory keys only; never exported. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Exact-request key: method, path and query values. Values of sensitive keys are
 * left out, fragments and credentials are ignored, bodies are never read.
 */
export function requestKey(method: string, urlWithParams: string, p: Privacy): string {
  const noFrag = urlWithParams.split('#')[0]!;
  const q = noFrag.indexOf('?');
  const path = (q < 0 ? noFrag : noFrag.slice(0, q)).replace(/\/\/[^/@]*@/, '//');
  const query =
    q < 0
      ? ''
      : noFrag
          .slice(q + 1)
          .split('&')
          .filter(Boolean)
          .map((pair) => {
            const i = pair.indexOf('=');
            const k = i < 0 ? pair : pair.slice(0, i);
            return isSensitiveKey(k, p.redactKeys) ? k : pair;
          })
          .sort()
          .join('&');
  return hash(`${method} ${path}?${query}`);
}
