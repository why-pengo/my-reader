import {
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Document, Progress } from '../documents';

/** The PDF view: draws the source PDF's pages with PDF.js and saves the visible page. */
@Component({
  selector: 'app-pdf',
  standalone: true,
  templateUrl: './pdf.html',
})
export class PdfView implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);

  readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  readonly doc = signal<Document | null>(null);
  readonly pages = signal<number[]>([]);
  readonly currentPage = signal(1);

  private pdf: PDFDocumentProxy | null = null;
  private paragraphIndex = 0;
  private readStatus: Document['read_status'] = 'unread';

  ngOnInit(): void {
    window.addEventListener('scroll', this.onScroll);
    this.http.get<Document>(`/api/documents/${this.id}`).subscribe({
      next: (doc) => {
        if (doc.kind !== 'pdf' || doc.status === 'queued' || doc.status === 'converting') {
          this.router.navigate(['/']);
          return;
        }
        this.doc.set(doc);
        this.http.get<Progress>(`/api/documents/${this.id}/progress`).subscribe((progress) => {
          this.paragraphIndex = progress.paragraph_index;
          this.readStatus = progress.read_status;
          this.currentPage.set(Math.max(1, progress.pdf_page));
          this.load();
        });
      },
    });
  }

  ngOnDestroy(): void {
    window.removeEventListener('scroll', this.onScroll);
  }

  onScroll = (): void => {
    const pages = Array.from(
      this.host.nativeElement.querySelectorAll('.pdf__page'),
    ) as HTMLElement[];
    if (pages.length === 0) {
      return;
    }
    const scrollHeight = document.documentElement.scrollHeight;
    const atEnd =
      scrollHeight > window.innerHeight &&
      window.scrollY + window.innerHeight >= scrollHeight - 2;
    const first = pages.find((page) => page.getBoundingClientRect().bottom > 64);
    const current = this.currentPage();
    const last = pages[pages.length - 1];
    const page = atEnd
      ? Number(last.getAttribute('data-page'))
      : first
        ? Number(first.getAttribute('data-page'))
        : current;
    if (page !== current) {
      this.currentPage.set(page);
      this.putProgress(page);
    }
  };

  private load(): void {
    GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', document.baseURI).href;
    getDocument({ url: `/api/documents/${this.id}/source` })
      .promise.then((pdf) => {
        this.pdf = pdf;
        this.pages.set(Array.from({ length: pdf.numPages }, (_, i) => i + 1));
        const saved = Math.min(this.currentPage(), pdf.numPages);
        this.currentPage.set(saved);
        afterNextRender(() => {
          this.renderPages();
          if (saved > 1) {
            this.scrollTo(saved);
          }
        }, { injector: this.injector });
      })
      .catch(() => this.router.navigate(['/']));
  }

  private renderPages(): void {
    const canvases = Array.from(
      this.host.nativeElement.querySelectorAll('canvas.pdf__canvas'),
    ) as HTMLCanvasElement[];
    canvases.forEach((canvas, i) => {
      void this.renderPage(i + 1, canvas);
    });
  }

  private async renderPage(pageNumber: number, canvas: HTMLCanvasElement): Promise<void> {
    const pdf = this.pdf;
    if (pdf === null) {
      return;
    }
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvas, viewport }).promise;
  }

  private scrollTo(page: number): void {
    const target = this.host.nativeElement.querySelector(`[data-page="${page}"]`);
    target?.scrollIntoView({ block: 'start' });
  }

  private putProgress(page: number): void {
    this.http
      .put(`/api/documents/${this.id}/progress`, {
        paragraph_index: this.paragraphIndex,
        pdf_page: page,
        read_status: this.readStatus,
        view: 'pdf',
      })
      .subscribe();
  }
}