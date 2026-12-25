import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CustomerService } from './services';

/** Starts a slow request and is destroyed before it completes (scenario 11). */
@Component({ selector: 'pg-short-lived', template: `<em>Short-lived widget loading customers…</em>` })
export class ShortLivedComponent {
  constructor() {
    inject(CustomerService).getCustomers({ component: 'ShortLivedComponent' }, 1500).pipe(takeUntilDestroyed()).subscribe();
  }
}
