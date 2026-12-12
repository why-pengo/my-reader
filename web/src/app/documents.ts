import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, forkJoin } from 'rxjs';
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

/** One chapter entry from `GET /api/documents/{id}/contents` (#46). */
export interface ContentsEntry {
  title: string;
  level: number;
  page: number | null;
  /** 0-based index among book.md's headings, or null when no heading matched. */
  heading: number | null;
}

@Injectable({ providedIn: 'root' })
export class DocumentsService {
  private readonly http = inject(HttpClient);

  readonly documents = signal<Document[]>([]);
  readonly percents = signal<Record<string, number>>({});
  readonly notice = signal<string | null>(null);

  private pollingHandle: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private listRequest = 0;
  private readonly blockCounts = new Map<string, number>();

  load(force = false): void {
    if (this.inFlight && !force) return;
    const request = ++this.listRequest;
    this.inFlight = true;

    this.http.get<Document[]>('/api/documents').subscribe({
      next: (docs) => {
        if (request !== this.listRequest) return;
        this.inFlight = false;
        this.documents.set(docs);

        const anyActive = docs.some((d) => d.status === 'queued' || d.status === 'converting');
        if (anyActive) {
          this.startPolling();
        } else {
          this.stopPolling();
        }

        docs
          .filter((d) => d.status === 'ready' && d.read_status === 'reading')
          .forEach((d) => this.enrich(d));
      },
      error: () => {
        if (request === this.listRequest) this.inFlight = false;
      },
    });
  }

  private enrich(doc: Document): void {
    const cached = this.blockCounts.get(doc.id);
    if (cached !== undefined) {
      this.http.get<Progress>(`/api/documents/${doc.id}/progress`).subscribe({
        next: (prog) => this.setPercent(doc.id, cached, prog.paragraph_index),
        error: () => {
          // ignore
        },
      });
      return;
    }
    forkJoin([
      this.http.get<Progress>(`/api/documents/${doc.id}/progress`),
      this.http.get<string>(`/api/documents/${doc.id}/markdown`, {
        responseType: 'text' as 'json',
      }),
    ]).subscribe({
      next: ([prog, markdown]) => {
        const total = blockCount(markdown);
        this.blockCounts.set(doc.id, total);
        this.setPercent(doc.id, total, prog.paragraph_index);
      },
      error: () => {
        // ignore
      },
    });
  }

  private setPercent(id: string, total: number, paragraphIndex: number): void {
    const pct =
      total <= 1
        ? 100
        : Math.min(100, Math.max(0, Math.round((100 * paragraphIndex) / (total - 1))));
    this.percents.update((p) => ({ ...p, [id]: pct }));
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
        this.load(true);
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 409) {
          const errorDetail = err.error as { id?: string };
          const id = errorDetail?.id;
          if (id) {
            const existing = this.documents().find((d) => d.id === id);
            if (existing) {
              this.notice.set(`Already in your library: ${existing.title}.`);
            } else {
              this.http.get<Document>(`/api/documents/${id}`).subscribe({
                next: (doc) => {
                  this.notice.set(`Already in your library: ${doc.title}.`);
                },
                error: () => {
                  this.notice.set(`Already in your library: ${file.name}.`);
                },
              });
            }
          }
        } else {
          const msg =
            (err.error as { message?: string })?.message ?? err.message ?? 'Unknown error';
          this.notice.set(msg);
        }
      },
    });
  }

  contents(id: string): Observable<ContentsEntry[]> {
    return this.http.get<ContentsEntry[]>(`/api/documents/${id}/contents`);
  }

  remove(doc: Document): void {
    this.http.delete(`/api/documents/${doc.id}`).subscribe({
      next: () => {
        this.documents.update((docs) => docs.filter((d) => d.id !== doc.id));
        this.load(true);
      },
      error: () => {
        this.notice.set(`Could not delete ${doc.title}.`);
      },
    });
  }
}
