import { enableProdMode, isDevMode } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { setup } from '../helpers';

// Vitest isolates test files, so production mode only affects this file.
enableProdMode();

describe('production mode', () => {
  it('is disabled by default, cannot be enabled, and prints nothing', () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(isDevMode()).toBe(false);
    const { http, ctrl, trace, traces } = setup({ console: true, historyLimit: -5 });
    expect(trace.enabled()).toBe(false);
    expect(trace.enable()).toBe(false);
    http.get('/api/a').subscribe();
    ctrl.expectOne('/api/a').flush({});
    expect(traces).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it('traces only with the explicit productionEnabled opt-in', () => {
    const { http, ctrl, trace, traces } = setup({ productionEnabled: true });
    expect(trace.enabled()).toBe(true);
    http.get('/api/a').subscribe();
    ctrl.expectOne('/api/a').flush({});
    expect(traces).toHaveLength(1);
  });
});
