import '@angular/compiler';
import { getTestBed } from '@angular/core/testing';
import { BrowserTestingModule, platformBrowserTesting } from '@angular/platform-browser/testing';
import { afterEach, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
});

// Files marked `@vitest-environment node` (SSR, package checks) run without a
// browser test platform, which would otherwise replace the server DOM adapter.
if (typeof document !== 'undefined') {
  getTestBed().initTestEnvironment(BrowserTestingModule, platformBrowserTesting(), {
    teardown: { destroyAfterEach: true },
  });
  // Vitest runs without globals, so register TestBed's teardown explicitly.
  afterEach(() => getTestBed().resetTestingModule());
}
