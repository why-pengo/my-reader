import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { MatToolbarModule } from '@angular/material/toolbar';
import { RouterOutlet } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { SettingsStore } from './settings';

@Component({
  selector: 'app-root',
  imports: [MatToolbarModule, RouterOutlet],
  templateUrl: './app.html',
})
export class App {
  private readonly http = inject(HttpClient);
  // Injected so the store loads saved settings and palette at startup, before
  // any view or sheet needs them. Nothing reads the field here on purpose.
  private readonly settings = inject(SettingsStore);

  /** 'ok' once the API answers, 'down' if it does not. */
  protected readonly apiStatus = toSignal(
    this.http.get<{ status: string }>('/api/health').pipe(
      map((r) => r.status),
      catchError(() => of('down')),
    ),
    { initialValue: 'checking' },
  );
}
