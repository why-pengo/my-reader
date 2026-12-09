import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { forkJoin } from 'rxjs';
import { Injectable, inject, signal } from '@angular/core';
import { blockCount } from './blocks';

export interface Document {
  id: string;
  title: string;
  kind: 'pdf' | 'markdown';
  status: 'queued' | 'converting' | 'ready' | 'failed';
  created_at: string;
  read_status: 'unread' | 'reading' | 'finished';
  error: string | null;
}

export interface Progress {
  document_id: string;
  paragraph_index: number;
  pdf_page: number;
  read_status: 'unread' | 'reading' | 'finished';
  view: string;
  updated_at: string;
}

@Injectable({ providedIn: 'root' })
export class DocumentsService {
  private readonly http = inject(HttpClient);

  readonly documents = signal<Document[]>([]);
  readonly percents = signal<Record<string, number>>({});
  readonly notice = signal<string | null>(null);

  private pollingHandle: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;

  load(): void {
    if (this.inFlight) return;
    this.inFlight = true;

    this.http.get<Document[]>('/api/documents').subscribe({
      next: (docs) => {
        this.documents.set(docs);
        this.percents.set({});
        this.inFlight = false;

        const anyActive = docs.some((d) => d.status === 'queued' || d.status === 'converting');
        if (anyActive) {
          this.startPolling();
        } else {
          this.stopPolling();
        }

        docs
          .filter((d) => d.status === 'ready' && d.read_status === 'reading')
          .forEach((d) => {
            forkJoin([
              this.http.get<Progress>(`/api/documents/${d.id}/progress`),
              this.http.get<string>(`/api/documents/${d.id}/markdown`, { responseType: 'text' as 'json' }),
            ]).subscribe({
              next: ([prog, markdown]) => {
                const total = blockCount(markdown);
                const pct =
                  total <= 1
                    ? 100
                    : Math.min(100, Math.max(0, Math.round((100 * prog.paragraph_index) / (total - 1))));
                this.percents.update((p) => ({ ...p, [d.id]: pct }));
              },
              error: () => {
                // ignore
              },
            });
          });
      },
      error: () => {
        this.inFlight = false;
      },
    });
  }

  private startPolling(): void {
    if (this.pollingHandle !== null) return;
    this.pollingHandle = setInterval(() => this.load(), 2000);
  }

  private stopPolling(): void {
    if (this.pollingHandle !== null) {
      clearInterval(this.pollingHandle);
      this.pollingHandle = null;
    }
  }

  upload(file: File): void {
    const formData = new FormData();
    formData.append('file', file);

    this.http.post<Document>('/api/documents', formData).subscribe({
      next: (doc) => {
        this.documents.update((docs) => [doc, ...docs]);
        this.notice.set(null);
        if (doc.status === 'queued' || doc.status === 'converting') {
          this.startPolling();
        }
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 409) {
          const errorDetail = err.error as { id?: string };
          const id = errorDetail?.id;
          if (id) {
            const existing = this.documents().find((d) => d.id === id);
            const title = existing?.title ?? file.name;
            this.notice.set(`Already in your library: ${title}.`);
          }
        } else {
          const msg =
            (err.error as { message?: string })?.message ?? err.message ?? 'Unknown error';
          this.notice.set(msg);
        }
      },
    });
  }

  remove(id: string): void {
    this.http.delete(`/api/documents/${id}`).subscribe({
      next: () => {
        this.documents.update((docs) => docs.filter((d) => d.id !== id));
      },
    });
  }
}
