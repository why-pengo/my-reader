import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DocumentsService, Document } from '../documents';

@Component({
  selector: 'app-library',
  templateUrl: './library.html',
  imports: [RouterLink],
})
export class Library implements OnInit {
  private readonly documentsService = inject(DocumentsService);

  readonly documents = this.documentsService.documents;
  readonly notice = this.documentsService.notice;
  readonly percents = this.documentsService.percents;
  readonly confirmingId = signal<string | null>(null);

  ngOnInit(): void {
    this.documentsService.load();
  }

  meta(doc: Document): string {
    if (doc.status === 'converting') return 'converting…';
    return doc.status;
  }

  percent(doc: Document): number {
    if (doc.read_status === 'unread') return 0;
    if (doc.read_status === 'finished') return 100;
    return this.percents()[doc.id] ?? 0;
  }

  label(doc: Document): string {
    if (doc.read_status === 'unread') return 'Unread';
    if (doc.read_status === 'finished') return 'Finished';
    const pct = this.percents()[doc.id];
    return pct === undefined ? 'Reading' : `Reading · ${pct}%`;
  }

  onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) {
      this.documentsService.upload(input.files[0]);
      input.value = '';
    }
  }

  askRemove(doc: Document): void {
    this.confirmingId.set(doc.id);
  }

  cancelRemove(): void {
    this.confirmingId.set(null);
  }

  remove(doc: Document): void {
    this.documentsService.remove(doc.id);
    this.confirmingId.set(null);
  }
}
