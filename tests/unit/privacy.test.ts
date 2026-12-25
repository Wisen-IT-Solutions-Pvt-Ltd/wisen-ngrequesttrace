import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { resolveConfig, type RequestTracePrivacyConfig } from '../../projects/wisen-ngrequesttrace/src/lib/config';
import { defaultSanitizeUrl, hash, isSensitiveKey, requestKey, sanitizeError, sanitizeLabel, sanitizeSource, sanitizeUrl } from '../../projects/wisen-ngrequesttrace/src/lib/privacy';

const priv = (p: RequestTracePrivacyConfig = {}) => resolveConfig({ privacy: p }, true, false).privacy;
const url = (u: string, p?: RequestTracePrivacyConfig) => sanitizeUrl(u, priv(p));

describe('URL sanitization', () => {
  it('removes query values by default and keeps keys', () => {
    expect(url('/api/customers?page=2&search=john&token=abc')).toBe('/api/customers?page=*&search=*&token=*');
  });

  it('keeps query values on request, but always redacts sensitive keys and secret-looking values', () => {
    const p = { includeQueryParams: true, redactKeys: ['ssn'] };
    expect(url('/api/x?page=2&access_token=abc&apiKey=k&X-Api-Key=k&code=c&ssn=1&postcode=600001', p)).toBe(
      '/api/x?page=2&access_token=[redacted]&apiKey=[redacted]&X-Api-Key=[redacted]&code=[redacted]&ssn=[redacted]&postcode=600001',
    );
    expect(url('/api/x?ref=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig', p)).toBe('/api/x?ref=[redacted]');
    expect(url('/api/x?flag&a1b2c3d4e5f6g7h8i9j0k1l2m3', p)).toBe('/api/x?flag&*');
  });

  it('removes embedded credentials and keeps the origin', () => {
    expect(url('https://user:pa:ss@api.example.com:8443/v1/items')).toBe('https://api.example.com:8443/v1/items');
    expect(url('//cdn.example.com/a')).toBe('//cdn.example.com/a');
  });

  it('removes fragments unless asked, and sanitizes kept fragments', () => {
    expect(url('/cb#access_token=abc&state=1')).toBe('/cb');
    expect(url('/cb#access_token=abc&state=1', { includeFragments: true, includeQueryParams: true })).toBe('/cb#access_token=[redacted]&state=1');
    expect(url('/page#section-2', { includeFragments: true })).toBe('/page#section-2');
    expect(url('/page#a1b2c3d4e5f6g7h8i9j0k1l2m3', { includeFragments: true })).toBe('/page#[redacted]');
  });

  it('redacts identifiers in path segments conservatively', () => {
    expect(url('/api/customers/42/orders/550e8400-e29b-41d4-a716-446655440000')).toBe('/api/customers/:id/orders/:uuid');
    expect(url('/api/files/9f86d081884c7d659a2feaa0c55ad015')).toBe('/api/files/:hash');
    expect(url('/api/users/john%40example.com')).toBe('/api/users/:email');
    expect(url('/api/auth/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toBe('/api/auth/:redacted');
    expect(url('/api/me/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig')).toBe('/api/me/:token');
    expect(url('/api/reset-password/abc')).toBe('/api/reset-password/:redacted');
    expect(url('/api/token/xyz/info')).toBe('/api/token/:redacted/info');
    expect(url('/api/v2/customer-orders/getCustomerOrdersForRegion')).toBe('/api/v2/customer-orders/getCustomerOrdersForRegion');
  });

  it('keeps ids when path redaction is off, but still removes emails and tokens', () => {
    const p = { redactPathParameters: false };
    expect(url('/api/customers/42', p)).toBe('/api/customers/42');
    expect(url('/api/users/a@b.io', p)).toBe('/api/users/:email');
    expect(url('/api/x/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig', p)).toBe('/api/x/:token');
  });

  it('runs a custom sanitizer on top and fails closed', () => {
    expect(url('/api/tenant/acme/x?q=1', { urlSanitizer: (raw, s) => `${s}|${raw.length}`.replace('acme', ':tenant') })).toBe('/api/tenant/:tenant/x?q=*|22');
    expect(
      url('/api/x', {
        urlSanitizer: () => {
          throw new Error('bug');
        },
      }),
    ).toBe('[unavailable]');
    expect(url('/api/x', { urlSanitizer: () => 42 as unknown as string })).toBe('[unavailable]');
  });

  it('removes control characters and caps the length', () => {
    expect(url('/api/a\u0000b\nc')).toBe('/api/a b c');
    expect(url(`/api/${'x'.repeat(3000)}`).length).toBe(2048);
    expect(defaultSanitizeUrl('/api/%E0%A4%A', priv())).toBe('/api/%E0%A4%A');
  });
});

describe('labels, sources and keys', () => {
  it('sanitizes labels', () => {
    expect(sanitizeLabel('  CustomerListComponent ', 100)).toBe('CustomerListComponent');
    expect(sanitizeLabel('AdminCustomerManagementComponent2', 100)).toBe('AdminCustomerManagementComponent2');
    expect(sanitizeLabel('user@example.com', 100)).toBe('[redacted]');
    expect(sanitizeLabel('Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr', 100)).toBe('[redacted]');
    expect(sanitizeLabel('abcdef', 4)).toBe('abc…');
    expect(sanitizeLabel(42, 10)).toBeUndefined();
    expect(sanitizeLabel(' \n ', 10)).toBeUndefined();
  });

  it('keeps only known source keys', () => {
    expect(sanitizeSource(null, 10)).toBeUndefined();
    expect(sanitizeSource({ tags: ['', 3 as unknown as string] }, 10)).toBeUndefined();
    const s = sanitizeSource({ component: 'C', tags: Array.from({ length: 12 }, (_, i) => `t${i}`), expect: ['polling', 'bogus' as 'polling'] }, 50)!;
    expect(s).toEqual({ component: 'C', tags: ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9'], expect: ['polling'] });
    expect(Object.isFrozen(s)).toBe(true);
  });

  it('recognises sensitive keys (substring for long keys, exact for short ones)', () => {
    expect(isSensitiveKey('refresh_token', [])).toBe(true);
    expect(isSensitiveKey('X-Session-Id', [])).toBe(true);
    expect(isSensitiveKey('key', [])).toBe(true);
    expect(isSensitiveKey('monkey', [])).toBe(false);
    expect(isSensitiveKey('page', [])).toBe(false);
    expect(isSensitiveKey('customerNumber', ['number'])).toBe(true);
    expect(isSensitiveKey('x', [''])).toBe(false);
  });

  it('builds exact-request keys that ignore sensitive values, fragments, credentials and order', () => {
    const p = priv();
    expect(requestKey('GET', '/a?x=1&y=2', p)).toBe(requestKey('GET', '/a?y=2&x=1#f', p));
    expect(requestKey('GET', '/a?token=1', p)).toBe(requestKey('GET', '/a?token=2', p));
    expect(requestKey('GET', '/a?x=1', p)).not.toBe(requestKey('GET', '/a?x=2', p));
    expect(requestKey('GET', 'https://u:p@h/a', p)).toBe(requestKey('GET', 'https://h/a', p));
    expect(requestKey('GET', '/a', p)).not.toBe(requestKey('POST', '/a', p));
    expect(hash('abc')).toMatch(/^[0-9a-z]+$/);
  });
});

describe('error sanitization', () => {
  const p = priv();
  it('summarizes HTTP errors without payloads', () => {
    const e = new HttpErrorResponse({ status: 503, statusText: 'Service Unavailable', url: '/api/x?token=abc', error: { detail: 'secret' } });
    expect(sanitizeError(e, p)).toEqual({ kind: 'http', confidence: 'confirmed', status: 503, statusText: 'Service Unavailable', name: 'HttpErrorResponse' });
  });

  it('classifies transport, timeout, parse and unknown errors', () => {
    expect(sanitizeError(new HttpErrorResponse({ status: 0, error: new ProgressEvent('error') }), p)).toMatchObject({ kind: 'transport', confidence: 'inferred' });
    expect(sanitizeError(new HttpErrorResponse({ status: 0, error: new ProgressEvent('timeout') }), p)).toMatchObject({ kind: 'timeout' });
    expect(sanitizeError(new HttpErrorResponse({ status: 200, error: { error: 'x' } }), p)).toMatchObject({ kind: 'parse', confidence: 'inferred' });
    expect(sanitizeError(new HttpErrorResponse({ status: 302 }), p)).toMatchObject({ kind: 'unknown', confidence: 'unknown' });
    const t = new Error('t');
    t.name = 'TimeoutError';
    expect(sanitizeError(t, p)).toEqual({ kind: 'timeout', confidence: 'inferred', name: 'TimeoutError' });
    expect(sanitizeError('string error', p)).toEqual({ kind: 'unknown', confidence: 'unknown' });
    expect(sanitizeError(null, p)).toEqual({ kind: 'unknown', confidence: 'unknown' });
  });

  it('excludes messages and stacks by default; includes them redacted when asked', () => {
    const e = new HttpErrorResponse({ status: 500, url: '/api/x?token=abc' });
    expect(sanitizeError(e, p).message).toBeUndefined();
    const on = priv({ includeErrorMessages: true, includeErrorStack: true });
    expect(sanitizeError(e, on).message).toBe('Http failure response for /api/x?[redacted]: 500 undefined');
    const err = new Error('boom');
    expect(sanitizeError(err, on).stack).toContain('boom');
    expect(sanitizeError(err, p).stack).toBeUndefined();
  });
});
