// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as api from 'wisen-ngrequesttrace';

const src = 'projects/wisen-ngrequesttrace/src/lib';

describe('package hygiene', () => {
  it('exports exactly the documented runtime API', () => {
    expect(Object.keys(api).sort()).toEqual(
      [
        'RequestTraceService',
        'TRACE_SCHEMA_VERSION',
        'createRequestTraceScope',
        'formatDiagnostic',
        'formatTrace',
        'formatWaterfall',
        'provideRequestTrace',
        'provideRequestTraceReporter',
        'requestTraceInterceptor',
        'skipRequestTrace',
        'traceContext',
        'withRequestTrace',
      ].sort(),
    );
  });

  it('has no runtime dependencies other than tslib, and Angular/RxJS as peers', () => {
    const pkg = JSON.parse(readFileSync('projects/wisen-ngrequesttrace/package.json', 'utf8')) as {
      dependencies: Record<string, string>;
      peerDependencies: Record<string, string>;
      sideEffects: boolean;
    };
    expect(Object.keys(pkg.dependencies)).toEqual(['tslib']);
    expect(Object.keys(pkg.peerDependencies).sort()).toEqual(['@angular/common', '@angular/core', 'rxjs']);
    expect(pkg.sideEffects).toBe(false);
  });

  it('uses only public Angular entry points; no private APIs, timers, DOM, storage, patching or network', () => {
    for (const file of readdirSync(src)) {
      // Code only: comments are stripped so prose like "the window." does not match.
    const code = readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
      for (const m of code.matchAll(/from '(@angular\/[^']+)'/g)) expect(['@angular/core', '@angular/common', '@angular/common/http']).toContain(m[1]);
      expect(code).not.toMatch(/ɵ/);
      expect(code).not.toMatch(/\bsetInterval\(|\bsetTimeout\(|requestAnimationFrame|MutationObserver|PerformanceObserver/);
      expect(code).not.toMatch(/\bwindow\.|\bdocument\.|localStorage|sessionStorage|indexedDB/);
      expect(code).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|prototype\.\w+\s*=/);
    }
  });
});
