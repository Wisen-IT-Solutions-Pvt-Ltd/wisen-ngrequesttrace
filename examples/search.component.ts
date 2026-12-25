import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { debounceTime, switchMap } from 'rxjs';
import { traceContext } from 'wisen-ngrequesttrace';

@Component({
  selector: 'app-search',
  template: `
    <input [value]="query()" (input)="query.set($any($event.target).value)" />
    @for (r of results() ?? []; track r) {
      <p>{{ r }}</p>
    }
  `,
})
export class SearchComponent {
  private readonly http = inject(HttpClient);
  readonly query = signal('');
  // switchMap cancels the previous request; mark that as expected so NRT004 stays informational.
  readonly results = toSignal(
    toObservable(this.query).pipe(
      debounceTime(200),
      switchMap((q) => this.http.get<string[]>('/api/search', { params: { q }, context: traceContext({ component: 'SearchComponent', method: 'search', expect: ['cancellation'] }) })),
    ),
  );
}
