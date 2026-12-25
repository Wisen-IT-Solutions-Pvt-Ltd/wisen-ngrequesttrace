import { InjectionToken } from '@angular/core';
import type { HttpRequest } from '@angular/common/http';
import type { DiagnosticSeverity, RequestDiagnosticCode, RequestTraceReporter, RequestTraceSource } from './models';

/** A substring (cheap, preferred) or a regular expression, matched against the request URL. */
export type UrlPattern = string | RegExp;

export interface EndpointThreshold {
  readonly pattern: UrlPattern;
  readonly slowThreshold?: number;
  readonly verySlowThreshold?: number;
  readonly pendingThreshold?: number;
}

export interface StormDetectionConfig {
  readonly enabled?: boolean;
  /** Executions within `windowMs` that count as a storm. Default 20. */
  readonly threshold?: number;
  readonly windowMs?: number;
  /** Endpoints that never count towards a storm. */
  readonly exclude?: readonly UrlPattern[];
  /** Per-endpoint storm thresholds, checked in addition to the global one. */
  readonly endpoints?: readonly { readonly pattern: UrlPattern; readonly threshold: number }[];
}

export interface RequestTracePrivacyConfig {
  /** Keep query values (sensitive keys stay redacted). Default false: values become `*`. */
  readonly includeQueryParams?: boolean;
  readonly includeFragments?: boolean;
  readonly includeErrorMessages?: boolean;
  readonly includeErrorStack?: boolean;
  /** Replace ids, UUIDs, hashes and tokens in path segments. Default true. */
  readonly redactPathParameters?: boolean;
  /** Extra sensitive key names, added to the built-in list. */
  readonly redactKeys?: readonly string[];
  /** Custom sanitizer. Receives the raw URL and the default-sanitized URL. Throwing fails closed. */
  readonly urlSanitizer?: (rawUrl: string, sanitized: string) => string;
  /** Maximum length of each attribution label. Default 100. */
  readonly maxLabelLength?: number;
}

export interface RequestTraceConsoleConfig {
  readonly enabled?: boolean;
  /** Use collapsed console groups. Default true. */
  readonly collapsed?: boolean;
  /** `grouped` (default), `plain` single entries, or `json`. */
  readonly format?: 'grouped' | 'plain' | 'json';
  /** Minimum diagnostic severity printed. Default `warning`. */
  readonly level?: DiagnosticSeverity;
  /** Print only error diagnostics and failed traces. */
  readonly errorsOnly?: boolean;
  /** Print only these diagnostic codes (for example `['NRT001']` for duplicates only). */
  readonly codes?: readonly RequestDiagnosticCode[];
  /** Print NRT004 cancellation diagnostics. Default false. */
  readonly logCancelled?: boolean;
  /** Also print every finished trace. Default false. */
  readonly logTraces?: boolean;
}

export interface RequestTraceConfig {
  /** Default: `isDevMode()`. */
  readonly enabled?: boolean;
  /** Required to trace in production mode. Default false. */
  readonly productionEnabled?: boolean;

  readonly historyLimit?: number;
  readonly diagnosticLimit?: number;
  readonly maxActiveTraces?: number;

  readonly slowRequestThreshold?: number;
  readonly verySlowRequestThreshold?: number;
  /** Pending longer than this raises NRT007. Default 10000 ms. */
  readonly pendingThreshold?: number;
  readonly endpointThresholds?: readonly EndpointThreshold[];
  /** Deliberately long requests (polling, streaming, uploads): no slow or pending warnings. */
  readonly longRunningUrls?: readonly UrlPattern[];

  readonly detectDuplicates?: boolean;
  readonly duplicateWindowMs?: number;
  /** Matching executions within the window that raise NRT001. Default 2. */
  readonly duplicateThreshold?: number;
  /** Also analyse POST, PUT, PATCH and DELETE (raises NRT012). Bodies are never compared. */
  readonly analyzeMutations?: boolean;
  /** Custom duplicate fingerprint. Return null to skip analysis. Held only in the short duplicate window. */
  readonly fingerprint?: (request: HttpRequest<unknown>) => string | null | undefined;

  readonly detectRetries?: boolean;
  /** Attempts beyond this are reported as excessive. Default 3. */
  readonly maxRetryAttempts?: number;
  /** How long after a failure a similar execution counts as a possible retry. Default 5000 ms. */
  readonly retryWindowMs?: number;

  readonly detectCancellation?: boolean;
  readonly captureProgress?: boolean;
  /** Active executions above this raise NRT008. Default 10. */
  readonly maxConcurrencyThreshold?: number;
  /** Consecutive failures of one endpoint that raise NRT009. Default 3. */
  readonly repeatedFailureThreshold?: number;
  /** Raise NRT010 once per endpoint for requests without attribution. Default false. */
  readonly reportUnattributed?: boolean;
  /** Identical diagnostics are stored and reported at most once per cooldown. Default 5000 ms; 0 disables. */
  readonly diagnosticCooldownMs?: number;

  readonly stormDetection?: boolean | StormDetectionConfig;

  readonly includeUrls?: readonly UrlPattern[];
  readonly excludeUrls?: readonly UrlPattern[];
  readonly excludeMethods?: readonly string[];
  /** Custom predicate, applied last. Return false to skip. Throwing skips the request. */
  readonly filter?: (request: HttpRequest<unknown>, source: RequestTraceSource | undefined) => boolean;

  readonly privacy?: RequestTracePrivacyConfig;
  readonly console?: boolean | RequestTraceConsoleConfig;
  /** Server-side rendering: tracing on by default, console output off by default. */
  readonly server?: { readonly enabled?: boolean; readonly console?: boolean };
}

export const REQUEST_TRACE_CONFIG = new InjectionToken<RequestTraceConfig>('REQUEST_TRACE_CONFIG');
export const REQUEST_TRACE_REPORTERS = new InjectionToken<readonly RequestTraceReporter[]>('REQUEST_TRACE_REPORTERS');

export interface Resolved {
  enabled: boolean;
  allowed: boolean;
  historyLimit: number;
  diagnosticLimit: number;
  maxActiveTraces: number;
  slow: number;
  verySlow: number;
  pending: number;
  endpointThresholds: readonly EndpointThreshold[];
  longRunning: readonly UrlPattern[];
  duplicates: boolean;
  dupWindow: number;
  dupThreshold: number;
  mutations: boolean;
  fingerprint: RequestTraceConfig['fingerprint'];
  retries: boolean;
  maxRetries: number;
  retryWindow: number;
  cancellation: boolean;
  progress: boolean;
  concurrency: number;
  failures: number;
  unattributed: boolean;
  cooldown: number;
  storm: { enabled: boolean; threshold: number; windowMs: number; exclude: readonly UrlPattern[]; endpoints: readonly { pattern: UrlPattern; threshold: number }[] };
  include: readonly UrlPattern[];
  exclude: readonly UrlPattern[];
  excludeMethods: readonly string[];
  filter: RequestTraceConfig['filter'];
  privacy: Required<Omit<RequestTracePrivacyConfig, 'urlSanitizer'>> & { urlSanitizer: RequestTracePrivacyConfig['urlSanitizer'] | undefined };
  console: Required<Omit<RequestTraceConsoleConfig, 'codes'>> & { codes: RequestTraceConsoleConfig['codes'] | undefined };
  warnings: string[];
}

/** Validates and fills in the configuration. Invalid values fall back to defaults, with a warning. */
export function resolveConfig(c: RequestTraceConfig = {}, devMode: boolean, server: boolean): Resolved {
  const warnings: string[] = [];
  const num = (key: string, v: number | undefined, d: number, min: number, max: number): number => {
    if (v === undefined) return d;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min) {
      warnings.push(`${key} must be a number >= ${min}; using ${d}.`);
      return d;
    }
    if (v > max) {
      warnings.push(`${key} is capped at ${max}.`);
      return max;
    }
    return Math.floor(v);
  };
  const big = 864e5;
  const slow = num('slowRequestThreshold', c.slowRequestThreshold, 1000, 1, big);
  let verySlow = num('verySlowRequestThreshold', c.verySlowRequestThreshold, Math.max(5000, slow), 1, big);
  if (verySlow < slow) {
    warnings.push('verySlowRequestThreshold is below slowRequestThreshold; using slowRequestThreshold.');
    verySlow = slow;
  }
  const s = typeof c.stormDetection === 'object' ? c.stormDetection : { enabled: c.stormDetection ?? true };
  const p = c.privacy ?? {};
  const con = typeof c.console === 'object' ? c.console : { enabled: c.console ?? true };
  const serverOn = c.server?.enabled ?? true;
  const allowed = (devMode || c.productionEnabled === true) && (!server || serverOn);
  const endpoints = (s.endpoints ?? []).filter((e) => {
    const ok = Number.isFinite(e.threshold) && e.threshold >= 1;
    if (!ok) warnings.push('stormDetection.endpoints[].threshold must be >= 1; entry ignored.');
    return ok;
  });
  return {
    allowed,
    enabled: allowed && (c.enabled ?? true),
    historyLimit: num('historyLimit', c.historyLimit, 100, 1, 10_000),
    diagnosticLimit: num('diagnosticLimit', c.diagnosticLimit, 200, 1, 5_000),
    maxActiveTraces: num('maxActiveTraces', c.maxActiveTraces, 500, 1, 10_000),
    slow,
    verySlow,
    pending: num('pendingThreshold', c.pendingThreshold, 10_000, 1, big),
    endpointThresholds: c.endpointThresholds ?? [],
    longRunning: c.longRunningUrls ?? [],
    duplicates: c.detectDuplicates ?? true,
    dupWindow: num('duplicateWindowMs', c.duplicateWindowMs, 500, 1, 60_000),
    dupThreshold: num('duplicateThreshold', c.duplicateThreshold, 2, 2, 1000),
    mutations: c.analyzeMutations ?? false,
    fingerprint: c.fingerprint,
    retries: c.detectRetries ?? true,
    maxRetries: num('maxRetryAttempts', c.maxRetryAttempts, 3, 1, 100),
    retryWindow: num('retryWindowMs', c.retryWindowMs, 5000, 1, big),
    cancellation: c.detectCancellation ?? true,
    progress: c.captureProgress ?? true,
    concurrency: num('maxConcurrencyThreshold', c.maxConcurrencyThreshold, 10, 1, 10_000),
    failures: num('repeatedFailureThreshold', c.repeatedFailureThreshold, 3, 2, 1000),
    unattributed: c.reportUnattributed ?? false,
    cooldown: num('diagnosticCooldownMs', c.diagnosticCooldownMs, 5000, 0, big),
    storm: {
      enabled: s.enabled ?? true,
      threshold: num('stormDetection.threshold', s.threshold, 20, 2, 10_000),
      windowMs: num('stormDetection.windowMs', s.windowMs, 1000, 1, 600_000),
      exclude: s.exclude ?? [],
      endpoints,
    },
    include: c.includeUrls ?? [],
    exclude: c.excludeUrls ?? [],
    excludeMethods: (c.excludeMethods ?? []).map((m) => m.toUpperCase()),
    filter: c.filter,
    privacy: {
      includeQueryParams: p.includeQueryParams ?? false,
      includeFragments: p.includeFragments ?? false,
      includeErrorMessages: p.includeErrorMessages ?? false,
      includeErrorStack: p.includeErrorStack ?? false,
      redactPathParameters: p.redactPathParameters ?? true,
      redactKeys: p.redactKeys ?? [],
      urlSanitizer: p.urlSanitizer,
      maxLabelLength: num('privacy.maxLabelLength', p.maxLabelLength, 100, 8, 1000),
    },
    console: {
      enabled: (con.enabled ?? true) && (!server || c.server?.console === true),
      collapsed: con.collapsed ?? true,
      format: con.format ?? 'grouped',
      level: con.level ?? 'warning',
      errorsOnly: con.errorsOnly ?? false,
      codes: con.codes,
      logCancelled: con.logCancelled ?? false,
      logTraces: con.logTraces ?? false,
    },
    warnings,
  };
}

/** Substring match for strings (no regex cost), `test` for regular expressions. */
export function matches(patterns: readonly UrlPattern[], value: string): boolean {
  for (const p of patterns) {
    if (typeof p === 'string' ? value.includes(p) : ((p.lastIndex = 0), p.test(value))) return true;
  }
  return false;
}
