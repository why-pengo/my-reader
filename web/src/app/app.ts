import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { MatToolbarModule } from '@angular/material/toolbar';
import { RouterOutlet } from '@angular/router';
import { catchError, map, of } from 'rxjs';

@Component({
  selector: 'app-root',
  imports: [MatToolbarModule, RouterOutlet],
  templateUrl: './app.html',
})
export class App {
  private readonly http = inject(HttpClient);

  /** 'ok' once the API answers, 'down' if it does not. */
  protected readonly apiStatus = toSignal(
    this.http.get<{ status: string }>('/api/health').pipe(
      map((r) => r.status),
      catchError(() => of('down')),
    ),
    { initialValue: 'checking' },
  );
}
